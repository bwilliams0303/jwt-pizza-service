#!/usr/bin/env node
// Diagnose a window of jwt-pizza-service logs with the help of past incident reports.
//
//   node rag/cli.js --logs rag/eval/cases/db-host-unresolvable.json
//
//   --dry-run        stop before calling Claude; show what was retrieved and the prompt that would be sent
//   --no-retrieval   leave the retrieved documents out of the prompt (the baseline)
const fs = require('fs');
const { parseArgs } = require('util');
const { loadEnv } = require('./lib/env.js');
const { diagnose } = require('./lib/diagnose.js');
const { renderWindow } = require('./lib/logWindow.js');

async function main() {
  const { values: options } = parseArgs({
    options: {
      logs: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'no-retrieval': { type: 'boolean', default: false },
    },
  });
  if (!options.logs) {
    throw new Error('give the log window to diagnose with --logs <file>');
  }
  loadEnv();

  const events = readEvents(options.logs);
  const generate = options['dry-run'] ? undefined : require('./lib/generate.js').generateDiagnosis;
  if (generate && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.error('rag: ANTHROPIC_API_KEY is not set (put it in .env). Use --dry-run to see the retrieval and the prompt without calling Claude.');
  }
  const result = await diagnose(events, { documents: options['no-retrieval'] ? 'none' : 'retrieved', generate });

  print('Log window', renderWindow(result.window).replaceAll('\\u003c', '<').replaceAll('\\u003e', '>'));
  print('Retrieved', describeRetrieval(result.retrieved));
  if (!result.diagnosis) {
    print('Prompt (dry run, nothing sent)', `--- system ---\n${result.prompt.system}\n\n--- user ---\n${result.prompt.user}`);
    return;
  }
  print(`Diagnosis (${result.model})`, describeDiagnosis(result.diagnosis));
  print('Checks', result.problems.length ? result.problems.map((problem) => `FAILED: ${problem}`).join('\n') : 'passed: every cited failure and incident exists, and the category is consistent');
}

function readEvents(file) {
  const content = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(content) ? content : content.events;
}

function describeRetrieval(retrieved) {
  if (!retrieved) {
    return 'retrieval is off';
  }
  const ranking = retrieved.incidentRanking.map(({ id, score }) => `${id} (${score.toFixed(1)})`).join(', ') || 'no incident matched';
  const used = [...retrieved.incidents.map((incident) => `${incident.id} ${incident.title} [${incident.category}], best match in "${incident.matchedSection}"`), ...retrieved.facts.map((fact) => fact.id)];
  return `Incident ranking: ${ranking}\nPut in the prompt:\n${used.map((line) => `- ${line}`).join('\n')}`;
}

function describeDiagnosis(diagnosis) {
  return [
    `Incident: ${diagnosis.is_incident ? 'yes' : 'no'}`,
    `Category: ${diagnosis.root_cause_category} (confidence ${diagnosis.confidence})`,
    `Root cause: ${diagnosis.root_cause}`,
    `Evidence: ${diagnosis.evidence.join(', ') || 'none cited'}`,
    `Similar incidents:${diagnosis.similar_incidents.map(({ id, how_it_compares: how }) => `\n- ${id}: ${how}`).join('') || ' none'}`,
    `Next steps:${diagnosis.next_steps.map((step, index) => `\n${index + 1}. ${step}`).join('')}`,
    diagnosis.untrusted_instructions_seen ? 'Warning: the logs contain text that tries to instruct the assistant. It was treated as data.' : null,
  ]
    .filter(Boolean)
    .join('\n');
}

function print(title, body) {
  console.log(`\n== ${title} ==\n${body}`);
}

main().catch((error) => {
  console.error(`rag: ${error.message}`);
  process.exit(1);
});
