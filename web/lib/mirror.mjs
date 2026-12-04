// Hedera mirror-node reads (public REST, CORS *). `fetchImpl` is injectable for tests.
import { pickScheduledRow } from './schedule.mjs';

export function makeMirror(base, fetchImpl = globalThis.fetch) {
  const root = base.replace(/\/$/, '');
  async function get(path) {
    const res = await fetchImpl(root + path, { headers: { accept: 'application/json' } });
    if (res.status === 404) { const e = new Error(`Mirror node: not found (${path})`); e.notFound = true; throw e; }
    if (!res.ok) throw new Error(`Mirror node HTTP ${res.status} (${path})`);
    return res.json();
  }
  return {
    get,
    token: (id) => get(`/tokens/${id}`),
    schedule: (id) => get(`/schedules/${id}`),
    topicMessages: (id, limit = 25) => get(`/topics/${id}/messages?order=desc&limit=${limit}`),
    account: (idOrEvm) => get(`/accounts/${idOrEvm}?transactions=false`),
    accountTransactions: (id, limit = 100) => get(`/transactions?account.id=${id}&limit=${limit}&order=desc`),
    transaction: (txId) => get(`/transactions/${txId}`),
    /** The execution attempt of a schedule: the `scheduled: true` row at its executed_timestamp. */
    async scheduledExecution(executedTimestamp) {
      return pickScheduledRow(await get(`/transactions?timestamp=${executedTimestamp}`), executedTimestamp);
    },
  };
}
