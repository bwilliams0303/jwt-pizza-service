// Step 2 of a diagnosis: find the past incidents and service facts most related to what the logs show.
const { loadCorpus, chunkCorpus } = require('./corpus.js');
const { buildIndex, search } = require('./bm25.js');

// The corpus is a few files, so the index is built in memory on every run. At a larger scale this is the part
// that becomes a stored, versioned index that is rebuilt when documents change.
function createRetriever(documents = loadCorpus()) {
  const byId = new Map(documents.map((document) => [document.id, document]));
  const index = buildIndex(chunkCorpus(documents));

  // Returns the best incidents (whole reports, ranked by their best-matching section) and the best fact sections.
  // Small limits on purpose: a near-miss document in the prompt does more harm than a missing one.
  //
  // pick chooses which end of the ranking is returned. 'best' is the real thing. The other two exist for the
  // evaluation: 'worst' returns the least related incidents and no facts (does it matter that the documents are
  // the right ones?) and 'all' returns the whole corpus (is searching better than sending everything?).
  function retrieve(query, { incidents = 2, facts = 2, pick = 'best' } = {}) {
    const take = (ranked, limit) => (pick === 'all' ? ranked : pick === 'worst' ? ranked.slice(-limit) : ranked.slice(0, limit));
    const hits = search(index, query, index.entries.length);

    const rankedIncidents = [];
    for (const { document: chunk, score } of hits.filter((hit) => hit.document.kind === 'incident')) {
      if (!rankedIncidents.some((incident) => incident.id === chunk.documentId)) {
        rankedIncidents.push({ ...byId.get(chunk.documentId), score, matchedSection: chunk.heading });
      }
    }

    const rankedFacts = hits.filter((hit) => hit.document.kind === 'fact').map(({ document: chunk, score }) => ({ id: chunk.id, heading: chunk.heading, text: chunk.text, score }));

    return { query, incidents: take(rankedIncidents, incidents), facts: pick === 'worst' ? [] : take(rankedFacts, facts), incidentRanking: rankedIncidents.map(({ id, score }) => ({ id, score })) };
  }

  const categories = [...new Set(documents.filter((document) => document.kind === 'incident').map((document) => document.category))];

  return { retrieve, categories, documents };
}

module.exports = { createRetriever };
