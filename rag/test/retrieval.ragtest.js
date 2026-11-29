const { tokenize, buildIndex, search } = require('../lib/bm25.js');
const { loadCorpus, parseDocument, chunkCorpus } = require('../lib/corpus.js');
const { createRetriever } = require('../lib/retriever.js');
const { loadCases, scoreRetrieval } = require('../eval/run.js');

describe('keyword search', () => {
  test('splits code-style names so they match plain words', () => {
    expect(tokenize('DB._getConnection threw ENOTFOUND at /api/order/menu')).toEqual(['db', 'get', 'connection', 'threw', 'enotfound', 'order', 'menu']);
  });

  test('ranks the document that shares the rare term first', () => {
    const index = buildIndex([
      { id: 'a', text: 'orders failed with a timeout calling the factory' },
      { id: 'b', text: 'orders failed with ENOTFOUND resolving the database host' },
      { id: 'c', text: 'orders succeeded' },
    ]);
    const hits = search(index, 'getaddrinfo ENOTFOUND while loading orders');
    expect(hits[0].document.id).toBe('b');
    expect(hits[0].score).toBeGreaterThan(2 * hits[1].score);
  });

  test('a term every document shares cannot outweigh one only a single document has', () => {
    const index = buildIndex([
      { id: 'common', text: 'orders orders orders orders' },
      { id: 'rare', text: 'orders enotfound' },
    ]);
    expect(search(index, 'orders enotfound')[0].document.id).toBe('rare');
  });

  test('returns nothing when no term matches', () => {
    expect(search(buildIndex([{ id: 'a', text: 'pizza' }]), 'kubernetes')).toEqual([]);
  });
});

// The corpus is input to the model, so it is checked like code: a report missing its root cause or resolution
// would be retrieved and cited with nothing useful in it.
describe('corpus', () => {
  const documents = loadCorpus();
  const incidents = documents.filter((document) => document.kind === 'incident');

  test('every incident report has the fields and sections a diagnosis relies on', () => {
    expect(incidents.length).toBeGreaterThan(0);
    for (const incident of incidents) {
      expect(incident).toMatchObject({ id: expect.stringMatching(/^INC-\d+$/), title: expect.any(String), date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), category: expect.any(String), environment: expect.any(String) });
      expect(incident.sections.map((section) => section.heading)).toEqual(expect.arrayContaining(['Summary', 'Detection', 'Root cause', 'Resolution']));
    }
  });

  test('document IDs are unique', () => {
    const ids = documents.map((document) => document.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('each chunk carries its document title', () => {
    const [chunk] = chunkCorpus([parseDocument('---\nid: X-1\ntitle: A title\n---\n## First\nbody text\n', { kind: 'fact' })]);
    expect(chunk).toMatchObject({ id: 'X-1#First', documentId: 'X-1', text: 'A title\nFirst\nbody text' });
  });

  test('rejects a document without front matter', () => {
    expect(() => parseDocument('## Just a heading\n', { file: 'bad.md' })).toThrow('bad.md has no front matter');
  });
});

// The retrieval gate: every captured failure that has a past incident must retrieve that incident first.
// A change to the corpus, the tokenizer, or the query that breaks this fails the build before it reaches a prompt.
describe('retrieval on the captured cases', () => {
  let score;
  beforeAll(async () => {
    score = await scoreRetrieval(loadCases(), createRetriever());
  });

  test('the matching past incident is ranked first for every case that has one', () => {
    const scored = score.rows.filter((row) => row.rank !== null);
    expect(scored.map((row) => [row.name, row.rank])).toEqual(scored.map((row) => [row.name, 1]));
    expect(score.recallAt1).toBe(1);
  });

  test('a failure with no past incident still retrieves its nearest look-alike, which the model has to tell apart', () => {
    expect(score.rows.find((row) => row.name === 'db-timeout')).toMatchObject({ expected: '(none)', top: 'INC-003' });
    expect(score.rows.find((row) => row.name === 'stale-token-after-logout')).toMatchObject({ expected: '(none)', top: 'INC-004' });
  });

  test('limits how many documents reach the prompt', () => {
    const retrieved = createRetriever().retrieve('unauthorized database factory order secret');
    expect(retrieved.incidents.length).toBeLessThanOrEqual(2);
    expect(retrieved.facts.length).toBeLessThanOrEqual(2);
  });
});
