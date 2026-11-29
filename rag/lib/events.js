// A log event is the unit every later step works on: { timestamp, component, level, type, data }.
// timestamp is unix epoch milliseconds; data is the JSON log line the service's logger wrote.

// The service's logger sends its events grouped into "streams": a set of labels plus [timestamp, line] pairs.
// This flattens those streams into events. Lines that are not JSON are kept as { message }.
function eventsFromStreams(streams) {
  const events = [];
  for (const { stream = {}, values = [] } of streams ?? []) {
    for (const [nanoseconds, line] of values) {
      events.push({
        timestamp: Number(BigInt(nanoseconds) / 1000000n),
        component: stream.component,
        level: stream.level,
        type: stream.type,
        data: parseLine(line),
      });
    }
  }
  return events.sort((a, b) => a.timestamp - b.timestamp);
}

function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return { message: line };
  }
}

module.exports = { eventsFromStreams };
