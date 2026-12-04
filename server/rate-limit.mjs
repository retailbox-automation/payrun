// Fixed-window per-key rate limiter, in memory. Keys are client IPs; the map is bounded.
export function createRateLimiter({ limit = 120, windowMs = 60_000, maxKeys = 20_000, now = Date.now } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');
  const windows = new Map();
  function sweep(t) {
    for (const [key, w] of windows) if (t - w.start >= windowMs) windows.delete(key);
    // still full of live windows: drop the oldest entries (Map keeps insertion order) rather than grow
    for (const key of windows.keys()) { if (windows.size < maxKeys) break; windows.delete(key); }
  }
  return {
    check(key) {
      const t = now();
      let w = windows.get(key);
      if (!w || t - w.start >= windowMs) {
        if (!w && windows.size >= maxKeys) sweep(t);
        w = { start: t, count: 0 };
        windows.set(key, w);
      }
      w.count += 1;
      const retryAfterSeconds = Math.max(1, Math.ceil((w.start + windowMs - t) / 1000));
      return { allowed: w.count <= limit, remaining: Math.max(0, limit - w.count), retryAfterSeconds };
    },
    size: () => windows.size,
  };
}

// Client key: the first X-Forwarded-For hop when running behind our proxy, otherwise the socket address.
export function clientKey(req, { trustProxy = true } = {}) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
    if (first && first.length <= 64 && /^[0-9a-fA-F:.]+$/.test(first)) return first;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}
