import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMirror } from './mirror.mjs';
import { fixture } from './fixtures-load.mjs';

const respond = (map) => async (url) => {
  const key = url.replace('https://m/api/v1', '');
  if (!(key in map)) return { ok: false, status: 404 };
  return { ok: true, status: 200, json: async () => map[key] };
};

test('scheduledExecution returns only the scheduled row at that exact timestamp', async () => {
  const m = makeMirror('https://m/api/v1/', respond({ '/transactions?timestamp=1796325501.113339539': fixture('tx-scheduled-invalid-signature.json') }));
  const row = await m.scheduledExecution('1796325501.113339539');
  assert.equal(row.result, 'INVALID_SIGNATURE');
  assert.equal(row.scheduled, true);
});
test('404 is flagged, other failures are plain errors, nothing is swallowed', async () => {
  const m = makeMirror('https://m/api/v1', respond({}));
  await assert.rejects(m.schedule('0.0.1'), (e) => e.notFound === true);
  const down = makeMirror('https://m/api/v1', async () => ({ ok: false, status: 503 }));
  await assert.rejects(down.token('0.0.5449'), /HTTP 503/);
  const offline = makeMirror('https://m/api/v1', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(offline.token('0.0.5449'), /Failed to fetch/);
});
test('paths', async () => {
  const seen = [];
  const m = makeMirror('https://m/api/v1', async (u) => { seen.push(u.replace('https://m/api/v1', '')); return { ok: true, status: 200, json: async () => ({}) }; });
  await m.topicMessages('0.0.9'); await m.account('0xabc'); await m.accountTransactions('0.0.7');
  assert.deepEqual(seen, ['/topics/0.0.9/messages?order=desc&limit=25', '/accounts/0xabc?transactions=false', '/transactions?account.id=0.0.7&limit=100&order=desc']);
});
