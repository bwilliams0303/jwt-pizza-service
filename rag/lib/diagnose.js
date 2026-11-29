// The whole pipeline, one step per line:
//   log events -> summary of the window -> search query -> retrieved incidents and facts -> prompt -> Claude -> checks
const { summarizeWindow, queryFromWindow } = require('./logWindow.js');
const { createRetriever } = require('./retriever.js');
const { buildPrompt } = require('./prompt.js');
const { verifyDiagnosis } = require('./verify.js');

// options.documents chooses what accompanies the log evidence in the prompt:
//   'retrieved'  the best-matching incidents and facts (the default, and the only one meant for real use)
//   'none'       nothing: the model sees the logs alone
//   'wrong'      the least related incidents, and no facts
//   'all'        the whole corpus
// The last three are the evaluation's comparison arms.
// options.generate is the model call; leave it out to stop after building the prompt (a dry run).
const PICK = { retrieved: 'best', wrong: 'worst', all: 'all' };

async function diagnose(events, { documents = 'retrieved', generate, retriever = createRetriever() } = {}) {
  const window = summarizeWindow(events);
  const retrieved = documents === 'none' ? null : retriever.retrieve(queryFromWindow(window), { pick: PICK[documents] });
  const prompt = buildPrompt({ window, retrieved, categories: retriever.categories });
  if (!generate) {
    return { window, retrieved, prompt };
  }
  const { diagnosis, model, usage } = await generate(prompt);
  const problems = verifyDiagnosis(diagnosis, { window, retrieved, categories: retriever.categories });
  return { window, retrieved, prompt, diagnosis, problems, model, usage };
}

module.exports = { diagnose };
