// Step 5 of a diagnosis: check the model's answer against what it was actually given.
// The model's output is a claim, not a fact. These checks are deterministic and catch the failures that can be
// caught without judgment: citing a past incident that was never retrieved, pointing at log evidence that is not
// in the window, or contradicting itself. A diagnosis that fails a check is shown with the problems attached.
const { UNKNOWN, NONE } = require('./prompt.js');

function verifyDiagnosis(diagnosis, { window, retrieved, categories }) {
  const problems = [];
  const signatureIds = new Set(window.signatures.map((signature) => signature.id));
  const retrievedIncidents = new Map((retrieved?.incidents ?? []).map((incident) => [incident.id, incident]));

  if (![...categories, UNKNOWN, NONE].includes(diagnosis.root_cause_category)) {
    problems.push(`category "${diagnosis.root_cause_category}" is not one of the known categories`);
  }
  for (const id of diagnosis.evidence) {
    if (!signatureIds.has(id)) {
      problems.push(`evidence ${id} is not a failure in this log window`);
    }
  }
  for (const { id } of diagnosis.similar_incidents) {
    if (!retrievedIncidents.has(id)) {
      problems.push(`cites ${id}, which was not among the retrieved incidents`);
    }
  }
  if (diagnosis.is_incident && diagnosis.evidence.length === 0) {
    problems.push('reports an incident without citing any log evidence');
  }
  if (diagnosis.is_incident === (diagnosis.root_cause_category === NONE)) {
    problems.push(`is_incident is ${diagnosis.is_incident} but the category is "${diagnosis.root_cause_category}"`);
  }

  // A named category has to be backed by a cited past incident of that category.
  const named = ![UNKNOWN, NONE].includes(diagnosis.root_cause_category);
  const backed = diagnosis.similar_incidents.some(({ id }) => retrievedIncidents.get(id)?.category === diagnosis.root_cause_category);
  if (retrieved && named && !backed) {
    problems.push(`names category "${diagnosis.root_cause_category}" without citing a retrieved incident of that category`);
  }

  return problems;
}

module.exports = { verifyDiagnosis };
