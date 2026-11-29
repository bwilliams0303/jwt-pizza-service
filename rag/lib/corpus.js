// The knowledge the assistant can retrieve: past incident reports and facts about the service, as Markdown files.
// Each file is split at its "## " headings into chunks, because a search for an error message should land on
// the section that quotes it, not on a whole document.
const fs = require('fs');
const path = require('path');

const CORPUS_DIR = path.join(__dirname, '..', 'corpus');

function loadCorpus(directory = CORPUS_DIR) {
  const documents = [];
  for (const kind of ['incidents', 'facts']) {
    const folder = path.join(directory, kind);
    for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.md')).sort()) {
      documents.push(parseDocument(fs.readFileSync(path.join(folder, file), 'utf8'), { kind: kind === 'incidents' ? 'incident' : 'fact', file: `${kind}/${file}` }));
    }
  }
  return documents;
}

// "---\nkey: value\n---\nbody" -> { id, title, category, ..., body, sections: [{ heading, text }] }
function parseDocument(markdown, extra = {}) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    throw new Error(`${extra.file ?? 'document'} has no front matter`);
  }
  const meta = Object.fromEntries(
    match[1]
      .split('\n')
      .filter((line) => line.includes(':'))
      .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()])
  );
  const body = match[2].trim();
  const sections = body
    .split(/^## /m)
    .filter((part) => part.trim())
    .map((part) => ({ heading: part.slice(0, part.indexOf('\n')).trim(), text: part.slice(part.indexOf('\n') + 1).trim() }));
  return { ...extra, ...meta, body, sections };
}

// One searchable chunk per section. The document title is repeated in each chunk's text so a chunk still says
// what it is about when read on its own.
function chunkCorpus(documents) {
  return documents.flatMap((document) =>
    document.sections.map((section) => ({
      id: `${document.id}#${section.heading}`,
      documentId: document.id,
      kind: document.kind,
      heading: section.heading,
      text: `${document.title}\n${section.heading}\n${section.text}`,
    }))
  );
}

module.exports = { loadCorpus, parseDocument, chunkCorpus };
