// BM25 keyword search: the lexical ranking that the research this trial is based on found to be a robust default.
// No embeddings and no vector database: the corpus is small, and the tokens that matter in operations text
// (error codes, messages, routes, function names) are exact strings that keyword search matches directly.

const K1 = 1.5;
const B = 0.75;

const STOPWORDS = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'were', 'with', 'js', 'node', 'async', 'error', 'api']);

// Lowercase words and numbers. camelCase and dotted names are split so getConnection matches "get connection".
function tokenize(text) {
  return String(text)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

// documents: [{ id, text, ... }]. Returns an index that search() reads.
function buildIndex(documents) {
  const documentFrequency = new Map();
  const entries = documents.map((document) => {
    const termCounts = new Map();
    const tokens = tokenize(document.text);
    for (const token of tokens) {
      termCounts.set(token, (termCounts.get(token) ?? 0) + 1);
    }
    for (const token of termCounts.keys()) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
    return { document, termCounts, length: tokens.length };
  });
  const averageLength = entries.reduce((sum, entry) => sum + entry.length, 0) / (entries.length || 1);
  return { entries, documentFrequency, averageLength };
}

// Ranked [{ document, score }], best first, without the documents that share no term with the query.
function search(index, query, limit = 5) {
  const queryTerms = new Set(tokenize(query));
  const total = index.entries.length;
  const results = [];
  for (const { document, termCounts, length } of index.entries) {
    let score = 0;
    for (const term of queryTerms) {
      const frequency = termCounts.get(term);
      if (!frequency) {
        continue;
      }
      const containing = index.documentFrequency.get(term);
      const idf = Math.log(1 + (total - containing + 0.5) / (containing + 0.5));
      score += (idf * frequency * (K1 + 1)) / (frequency + K1 * (1 - B + (B * length) / index.averageLength));
    }
    if (score > 0) {
      results.push({ document, score });
    }
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}

module.exports = { tokenize, buildIndex, search };
