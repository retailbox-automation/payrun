// Short-lived cache for live reads, so a crowd of agents cannot turn into a crowd of public-RPC calls.
// Concurrent callers of the same key share one in-flight promise. Failures are not cached.
export function createTtlCache({ ttlMs = 10_000, maxEntries = 500, now = Date.now } = {}) {
  const entries = new Map();
  return {
    async get(key, load) {
      const t = now();
      const hit = entries.get(key);
      if (hit && hit.expires > t) return hit.promise;
      const promise = Promise.resolve().then(load);
      entries.set(key, { promise, expires: t + ttlMs });
      promise.catch(() => { if (entries.get(key)?.promise === promise) entries.delete(key); });
      if (entries.size > maxEntries) {
        for (const [k, v] of entries) { if (v.expires <= t) entries.delete(k); }
        for (const k of entries.keys()) { if (entries.size <= maxEntries) break; entries.delete(k); }
      }
      return promise;
    },
    size: () => entries.size,
  };
}
