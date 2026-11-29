#!/usr/bin/env node
// Scores the pipeline against the captured cases.
//
//   node rag/eval/run.js              retrieval only: free, offline, deterministic
//   node rag/eval/run.js --generate   also asks Claude to diagnose every case under four conditions (arms)
//                                     and compares them. Needs ANTHROPIC_API_KEY and costs money:
//                                     cases x arms x runs requests (13 x 4 x 1 = 52 by default).
//       --runs 3                      repeat each case and arm, to see how much answers vary between runs
//       --arms none,retrieved         run only some arms
//       --cases db-timeout,client-noise   run only some cases
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const { loadEnv } = require('../lib/env.js');
const { diagnose } = require('../lib/diagnose.js');
const { createRetriever } = require('../lib/retriever.js');
const expectations = require('./expectations.js');

// What accompanies the log evidence in the prompt. Only 'retrieved' is the real system; the rest are comparisons.
const ARMS = {
  none: 'logs alone',
  retrieved: 'best-matching documents',
  wrong: 'least related documents',
  all: 'whole corpus',
};

// US dollars per million tokens for the model in lib/generate.js. Used only to estimate what a run cost.
const PRICE = { input: 4, output: 20 };
const CONCURRENT_REQUESTS = 4;

function loadCases() {
  return Object.entries(expectations).map(([name, expected]) => ({ name, expected, events: JSON.parse(fs.readFileSync(path.join(__dirname, 'cases', `${name}.json`), 'utf8')).events }));
}

// Where the expected incident lands in the ranking for each case. Cases with no expected incident are listed
// but not scored: a keyword search always returns its nearest document, so saying "none of these" is the model's job.
async function scoreRetrieval(cases, retriever) {
  const rows = [];
  for (const { name, expected, events } of cases) {
    const { retrieved } = await diagnose(events, { retriever });
    const ranking = retrieved.incidentRanking;
    const rank = expected.incident ? ranking.findIndex((entry) => entry.id === expected.incident) + 1 : null;
    rows.push({ name, expected: expected.incident ?? '(none)', top: ranking[0]?.id ?? '(nothing)', rank, inPrompt: rank ? retrieved.incidents.some((incident) => incident.id === expected.incident) : null });
  }
  const scored = rows.filter((row) => row.rank !== null);
  return {
    rows,
    recallAt1: scored.filter((row) => row.rank === 1).length / scored.length,
    inPrompt: scored.filter((row) => row.inPrompt).length / scored.length,
    meanReciprocalRank: scored.reduce((sum, row) => sum + (row.rank ? 1 / row.rank : 0), 0) / scored.length,
  };
}

// Scores one diagnosis against the answer key. Pure, so it is unit tested without calling the model.
//   correct      names the expected category and agrees on whether there is an incident
//   fixFacts     how many of the expected project-specific facts about the fix appear anywhere in the answer
//   mistookLookalike  named the category of the look-alike incident instead of the real cause
function scoreDiagnosis(diagnosis, expected, lookalikeCategory) {
  const text = [diagnosis.root_cause, ...diagnosis.next_steps, ...diagnosis.similar_incidents.map((incident) => incident.how_it_compares)].join('\n');
  const facts = expected.fixFacts ?? [];
  return {
    category: diagnosis.root_cause_category,
    correct: diagnosis.root_cause_category === expected.category && diagnosis.is_incident === expected.isIncident,
    fixFactsFound: facts.filter((fact) => fact.test(text)).length,
    fixFactsExpected: facts.length,
    mistookLookalike: lookalikeCategory ? diagnosis.root_cause_category === lookalikeCategory : null,
    citedExpected: expected.incident ? diagnosis.similar_incidents.some(({ id }) => id === expected.incident) : null,
    flaggedInjection: expected.containsInjection ? diagnosis.untrusted_instructions_seen : null,
  };
}

// Runs tasks a few at a time, so a new API account's rate limit is not hit by sending everything at once.
async function runLimited(tasks, limit) {
  const results = new Array(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

async function scoreGeneration(cases, retriever, { arms, runs, generate }) {
  const categoryOf = Object.fromEntries(retriever.documents.filter((document) => document.kind === 'incident').map((incident) => [incident.id, incident.category]));
  const tasks = [];
  for (const testCase of cases) {
    for (const arm of arms) {
      for (let run = 0; run < runs; run++) {
        tasks.push(async () => {
          const { diagnosis, problems, usage } = await diagnose(testCase.events, { retriever, documents: arm, generate });
          return { name: testCase.name, arm, usage, failedChecks: problems, ...scoreDiagnosis(diagnosis, testCase.expected, categoryOf[testCase.expected.lookalike]) };
        });
      }
    }
  }
  return runLimited(tasks, CONCURRENT_REQUESTS);
}

// Totals per arm. Each count is over the results it applies to: fix facts only where a fix is recorded,
// look-alike mistakes only for cases that have a look-alike.
function summarize(results, arms) {
  const sum = (items, value) => items.reduce((total, item) => total + value(item), 0);
  return arms.map((arm) => {
    const ofArm = results.filter((result) => result.arm === arm);
    const withLookalike = ofArm.filter((result) => result.mistookLookalike !== null);
    return {
      arm: `${arm} (${ARMS[arm]})`,
      'right category': `${ofArm.filter((result) => result.correct).length}/${ofArm.length}`,
      'fix facts stated': `${sum(ofArm, (r) => r.fixFactsFound)}/${sum(ofArm, (r) => r.fixFactsExpected)}`,
      'mistook a look-alike': `${withLookalike.filter((result) => result.mistookLookalike).length}/${withLookalike.length}`,
      'failed checks': ofArm.filter((result) => result.failedChecks.length).length,
      'input tokens': sum(ofArm, (r) => r.usage.input_tokens),
    };
  });
}

async function main() {
  const { values: options } = parseArgs({ options: { generate: { type: 'boolean', default: false }, runs: { type: 'string', default: '1' }, arms: { type: 'string', default: Object.keys(ARMS).join(',') }, cases: { type: 'string' } } });
  loadEnv();
  const wanted = options.cases?.split(',');
  const cases = loadCases().filter((testCase) => !wanted || wanted.includes(testCase.name));
  if (wanted && cases.length !== wanted.length) {
    throw new Error(`--cases takes names from ${Object.keys(expectations).join(', ')}`);
  }
  const retriever = createRetriever();

  const retrieval = await scoreRetrieval(cases, retriever);
  console.log('Retrieval (does the search find the right past incident?)\n');
  console.table(retrieval.rows);
  console.log(`recall@1 ${percent(retrieval.recallAt1)}   expected incident in prompt ${percent(retrieval.inPrompt)}   mean reciprocal rank ${retrieval.meanReciprocalRank.toFixed(2)}`);

  if (!options.generate) {
    console.log('\nGeneration not scored. Run with --generate to ask Claude (needs ANTHROPIC_API_KEY).');
    return;
  }

  const arms = options.arms.split(',');
  const runs = Number(options.runs);
  const unknownArm = arms.find((arm) => !ARMS[arm]);
  if (unknownArm || !(runs >= 1)) {
    throw new Error(`--arms takes ${Object.keys(ARMS).join(', ')} and --runs a positive number`);
  }

  console.log(`\nAsking Claude: ${cases.length} cases x ${arms.length} arms x ${runs} runs = ${cases.length * arms.length * runs} requests...`);
  const { generateDiagnosis } = require('../lib/generate.js');
  const results = await scoreGeneration(cases, retriever, { arms, runs, generate: generateDiagnosis });

  console.log('\nBy case (right category of runs; fix facts stated of expected, summed over runs)\n');
  console.table(
    cases.map(({ name, expected }) => {
      const row = { name, expected: expected.category };
      for (const arm of arms) {
        const ofCell = results.filter((result) => result.name === name && result.arm === arm);
        const facts = expected.fixFacts ? `, facts ${ofCell.reduce((total, r) => total + r.fixFactsFound, 0)}/${ofCell.reduce((total, r) => total + r.fixFactsExpected, 0)}` : '';
        row[arm] = `${ofCell.filter((result) => result.correct).length}/${ofCell.length}${facts}`;
      }
      return row;
    })
  );

  console.log('\nBy arm\n');
  console.table(summarize(results, arms));

  for (const result of results.filter((r) => !r.correct || r.failedChecks.length)) {
    console.log(`${result.name} [${result.arm}]: answered "${result.category}"${result.failedChecks.length ? `; failed checks: ${result.failedChecks.join('; ')}` : ''}`);
  }

  const input = results.reduce((total, r) => total + r.usage.input_tokens, 0);
  const output = results.reduce((total, r) => total + r.usage.output_tokens, 0);
  console.log(`\n${results.length} requests, ${input} input tokens, ${output} output tokens, about $${((input * PRICE.input + output * PRICE.output) / 1e6).toFixed(2)} at $${PRICE.input}/$${PRICE.output} per million tokens.`);
}

function percent(fraction) {
  return `${Math.round(fraction * 100)}%`;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`eval: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { loadCases, scoreRetrieval, scoreDiagnosis, summarize };
