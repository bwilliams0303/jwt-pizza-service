// Step 1 of a diagnosis: shrink a window of raw log events into the few facts worth reasoning about.
// A window can hold thousands of events; what matters is which distinct failures happened, how often,
// on which routes, and what was still working. Everything here is deterministic.

const MAX_TEXT = 300;
const MAX_STACK_LINES = 3;

function summarizeWindow(events, { maxSignatures = 12 } = {}) {
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const failures = new Map();
  const routes = new Map();
  const counts = {};

  for (const event of sorted) {
    const bucket = `${event.type}/${event.level}`;
    counts[bucket] = (counts[bucket] ?? 0) + 1;

    if (event.type === 'http') {
      const route = `${event.data.method} ${normalizePath(event.data.path)}`;
      const stats = routes.get(route) ?? { route, total: 0, failed: 0 };
      stats.total += 1;
      stats.failed += event.level === 'info' ? 0 : 1;
      routes.set(route, stats);
    }

    if (event.level === 'info') {
      continue;
    }
    const kind = describe(event);
    const failure = failures.get(kind) ?? { kind, type: event.type, level: event.level, count: 0, first: event.timestamp, routes: new Set(), sample: compact(event.data) };
    failure.count += 1;
    failure.last = event.timestamp;
    if (event.data.method) {
      failure.routes.add(`${event.data.method} ${normalizePath(event.data.path)}`);
    }
    failures.set(kind, failure);
  }

  const signatures = [...failures.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, maxSignatures)
    .map(({ kind, routes, ...failure }, index) => ({ id: `S${index + 1}`, description: routes.size ? `${kind} on ${[...routes].join(', ')}` : kind, ...failure }));

  return {
    from: sorted[0]?.timestamp ?? null,
    to: sorted.at(-1)?.timestamp ?? null,
    total: sorted.length,
    counts,
    sinceFirstFailure: sinceFirstFailure(sorted),
    routes: [...routes.values()].sort((a, b) => b.failed - a.failed || b.total - a.total),
    signatures,
  };
}

// What kind of failure an event is, without the route. The same error on five routes is one failure seen on
// five routes, not five failures: an exception and the 500 it caused each appear once, however many routes they hit.
function describe({ type, data }) {
  if (type === 'http') {
    const auth = data.authorized ? (data.user ? 'authenticated' : 'authorization header sent but no user resolved') : 'no authorization header';
    return `http ${data.statusCode} "${firstLine(data.resBody?.message)}" (${auth})`;
  }
  if (type === 'exception') {
    return `exception "${firstLine(data.message)}"`;
  }
  if (type === 'factory') {
    return `factory call rejected "${firstLine(data.resBody?.message)}"`;
  }
  return `${type} "${firstLine(data.message)}"`;
}

// /api/franchise/12/store/3?x=1 and /api/franchise/9/store/4 are the same route.
function normalizePath(path = '') {
  return path.split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id');
}

function firstLine(text) {
  return String(text ?? '').split('\n')[0].slice(0, MAX_TEXT);
}

// What kept working and what did not, counted from the first failure on. Absence is evidence:
// "no database statements since the first failure" points somewhere very different from "statements continue".
function sinceFirstFailure(events) {
  const start = events.findIndex((event) => event.level !== 'info');
  if (start === -1) {
    return null;
  }
  const after = events.slice(start);
  const count = (test) => after.filter(test).length;
  return {
    at: events[start].timestamp,
    dbStatements: count((e) => e.type === 'db'),
    factoryOk: count((e) => e.type === 'factory' && e.level === 'info'),
    factoryFailed: count((e) => e.type === 'factory' && e.level !== 'info'),
    exceptions: count((e) => e.type === 'exception' && e.level === 'error'),
    http5xx: count((e) => e.type === 'http' && e.data.statusCode >= 500),
    http4xx: count((e) => e.type === 'http' && e.data.statusCode >= 400 && e.data.statusCode < 500),
    httpOk: count((e) => e.type === 'http' && e.data.statusCode < 400),
    tokensAccepted: count((e) => e.type === 'http' && e.data.authorized && e.data.user),
    tokensRejected: count((e) => e.type === 'http' && e.data.authorized && !e.data.user),
    ...signedInUsers(events.slice(0, start), after),
  };
}

// Which signed-in users the service stopped recognizing when the failures began, and the last thing each did
// while still recognized. A summary of failures alone hides this, and it separates causes that otherwise look
// identical: one diner who logged out and kept using the token, against a fault that logged everyone out.
function signedInUsers(before, after) {
  const lastSeen = new Map();
  for (const event of before) {
    if (event.type === 'http' && event.data.user) {
      lastSeen.set(event.data.user.id, event);
    }
  }
  const stillRecognized = new Set(after.filter((event) => event.type === 'http' && event.data.user).map((event) => event.data.user.id));
  const lost = [...lastSeen.entries()].filter(([id]) => !stillRecognized.has(id)).map(([id, event]) => ({ id, at: event.timestamp, lastRequest: `${event.data.method} ${normalizePath(event.data.path)}`, statusCode: event.data.statusCode }));
  return { usersBefore: lastSeen.size, usersStillRecognized: [...lastSeen.keys()].filter((id) => stillRecognized.has(id)).length, usersLost: lost };
}

// How the signed-in users fared, for the prompt. Kept out of the search query: the routes named here are whatever
// each user happened to do last, which would pull the search toward unrelated reports.
const MAX_USERS_LISTED = 5;

function userLines(since) {
  if (!since || since.usersBefore === 0) {
    return [];
  }
  const lines = [`Signed-in users seen before the first failure: ${since.usersBefore}. Still recognized after it: ${since.usersStillRecognized}.`];
  for (const user of since.usersLost.slice(0, MAX_USERS_LISTED)) {
    lines.push(`User ${user.id} was not recognized again. Their last recognized request was ${user.lastRequest} (${user.statusCode}) at ${iso(user.at)}.`);
  }
  if (since.usersLost.length > MAX_USERS_LISTED) {
    lines.push(`${since.usersLost.length - MAX_USERS_LISTED} more users were not recognized again.`);
  }
  return lines;
}

// The same counts as sentences, in the words an incident report would use.
function observations(window) {
  const since = window.sinceFirstFailure;
  if (!since) {
    return ['No warn or error events in the window.'];
  }
  return [
    since.http5xx || since.exceptions ? `${since.http5xx} responses with a 5xx status and ${since.exceptions} exception events.` : 'No 5xx responses and no exception events.',
    since.dbStatements ? `db log events continue (${since.dbStatements} statements).` : 'db log events stop: no statement was logged.',
    since.factoryOk || since.factoryFailed ? `factory log events: ${since.factoryOk} ok, ${since.factoryFailed} failed.` : 'No factory log events.',
    `${since.http4xx} responses with a 4xx status, ${since.httpOk} successful responses.`,
    `Requests that carried a token: ${since.tokensAccepted} recognized as a signed-in user, ${since.tokensRejected} not.`,
  ];
}

// A copy of a log line small enough to show the model: long strings cut, stacks trimmed to their top frames.
function compact(value, key = '') {
  if (typeof value === 'string') {
    if (key === 'stack') {
      return value.split('\n').slice(0, MAX_STACK_LINES).join('\n');
    }
    return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 5).map((item) => compact(item));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, compact(v, k)]));
  }
  return value;
}

// The window as text for the prompt. Sample log lines are attacker-influenced (request bodies are logged),
// so angle brackets are escaped: nothing inside a sample can close the tag the prompt wraps it in.
function renderWindow(window) {
  const lines = [];
  lines.push(`Window: ${iso(window.from)} to ${iso(window.to)}, ${window.total} log events.`);
  lines.push(`Events by type/level: ${Object.entries(window.counts).map(([k, n]) => `${k}=${n}`).join(', ')}`);
  lines.push('', `Since the first failure${window.sinceFirstFailure ? ` at ${iso(window.sinceFirstFailure.at)}` : ''}:`);
  for (const observation of [...observations(window), ...userLines(window.sinceFirstFailure)]) {
    lines.push(`- ${observation}`);
  }
  lines.push('', 'Routes (failed/total):');
  for (const { route, failed, total } of window.routes) {
    lines.push(`- ${route}: ${failed}/${total}`);
  }
  lines.push('', window.signatures.length ? 'Distinct failures:' : 'Distinct failures: none');
  for (const signature of window.signatures) {
    lines.push(`[${signature.id}] x${signature.count}, ${iso(signature.first)} to ${iso(signature.last)}: ${signature.description}`);
    lines.push(`    sample: ${JSON.stringify(signature.sample)}`);
  }
  return lines.join('\n').replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
}

// The search query: the text of the failures, in the tokens past incident reports quote (messages, error codes,
// routes, the function that threw), plus the observations above.
// When anything failed at error level, only those failures are used. Responses in the 400s are usually a caller's
// mistake, and their text (which callers partly control) should not steer the search away from a real fault.
function queryFromWindow(window) {
  const errors = window.signatures.filter((signature) => signature.level === 'error');
  const failures = (errors.length ? errors : window.signatures).map(({ description, sample }) =>
    [description, sample.message, throwSite(sample.stack), sample.resBody?.message, throwSite(sample.resBody?.stack)].filter(Boolean).join(' ')
  );
  return [...failures, ...observations(window)].join('\n');
}

// The first frame of a stack trace: where the error was thrown. Deeper frames are shared by unrelated failures.
function throwSite(stack) {
  return stack?.split('\n')[1]?.trim();
}

function iso(timestamp) {
  return timestamp === null || timestamp === undefined ? 'n/a' : new Date(timestamp).toISOString();
}

module.exports = { summarizeWindow, renderWindow, queryFromWindow, normalizePath };
