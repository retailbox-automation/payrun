// Display formatting. Pure, deterministic, no I/O. `null`/`undefined` always render as "not recorded".
export const NOT_RECORDED = 'not recorded';

/** "50000" with 6 decimals -> "0.05". Exact (BigInt), trims trailing zeros but keeps at least 2 decimals. */
export function formatUnits(units, decimals) {
  if (units == null || !/^\d+$/.test(String(units)) || !Number.isInteger(decimals) || decimals < 0) return NOT_RECORDED;
  const s = String(BigInt(units)).padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  let frac = s.slice(s.length - decimals).replace(/0+$/, '');
  if (frac.length < 2) frac = frac.padEnd(Math.min(2, decimals), '0');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${withCommas}.${frac}` : withCommas;
}

/** Seconds -> "2 h 5 min", "4 min 10 s", "35 s". Negative or non-finite -> NOT_RECORDED. */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return NOT_RECORDED;
  const s = Math.floor(seconds);
  if (s < 60) return `${s} s`;
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return h ? `${d} d ${h} h` : `${d} d`;
  if (h > 0) return m ? `${h} h ${m} min` : `${h} h`;
  return `${m} min ${s % 60} s`;
}

/** "5 min ago" style, coarse (largest unit(s) only). */
export function timeAgo(seconds) {
  if (!Number.isFinite(seconds)) return NOT_RECORDED;
  if (seconds < 0) return 'in the future';
  if (seconds < 5) return 'just now';
  return `${formatDuration(seconds)} ago`;
}

/** Countdown "mm:ss" (or "h:mm:ss" past an hour). Clamped at 00:00. */
export function formatCountdown(seconds) {
  if (!Number.isFinite(seconds)) return NOT_RECORDED;
  const t = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

export function shortHex(hex, head = 6, tail = 4) {
  if (typeof hex !== 'string' || hex.length <= head + tail + 1) return hex ?? NOT_RECORDED;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

/** ISO-ish "2026-12-03 19:16:52 UTC" from epoch ms. */
export function formatUtc(ms) {
  if (!Number.isFinite(ms)) return NOT_RECORDED;
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}
