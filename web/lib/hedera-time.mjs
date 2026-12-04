// Hedera timestamps are "seconds.nanos" strings. Pure helpers, no I/O.
const TS = /^(\d+)\.(\d{1,9})$/;

export function parseTimestamp(ts) {
  const m = typeof ts === 'string' ? TS.exec(ts) : null;
  if (!m) return null;
  return { seconds: Number(m[1]), nanos: Number(m[2].padEnd(9, '0')) };
}

/** Milliseconds since the Unix epoch, or null when the value is not a Hedera timestamp. */
export function timestampToMs(ts) {
  const p = parseTimestamp(ts);
  return p ? p.seconds * 1000 + Math.floor(p.nanos / 1e6) : null;
}

/** Compare two Hedera timestamps exactly (nanosecond resolution). Returns -1, 0 or 1; null on bad input. */
export function compareTimestamps(a, b) {
  const x = parseTimestamp(a), y = parseTimestamp(b);
  if (!x || !y) return null;
  if (x.seconds !== y.seconds) return x.seconds < y.seconds ? -1 : 1;
  if (x.nanos !== y.nanos) return x.nanos < y.nanos ? -1 : 1;
  return 0;
}

/** Transaction id from the run record ("0.0.1-100-200") to the mirror-node path form is the same string;
 *  the SDK prints "0.0.1@100.200". Accept both and return the dash form. */
export function normalizeTxId(id) {
  if (typeof id !== 'string') return null;
  const at = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(id);
  if (at) return `${at[1]}-${at[2]}-${at[3].padStart(9, '0')}`;
  return /^\d+\.\d+\.\d+-\d+-\d+$/.test(id) ? id : null;
}
