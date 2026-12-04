import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createToolRegistry, ToolInputError } from './tools.mjs';
import { formatUnits } from './runs.mjs';
import { HEDERA } from './constants.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const NOW = 1796414300 * 1000;

function fakeDeps(overrides = {}) {
  const calls = [];
  const mirrorGet = async path => {
    calls.push(path);
    let m = /^schedules\/(0\.0\.\d+)$/.exec(path);
    if (m) { try { return fixture(`schedule-${m[1]}`); } catch { throw new Error('Hedera mirror HTTP 404'); } }
    m = /^transactions\?timestamp=(\d+)\.(\d+)$/.exec(path);
    if (m) {
      const byTs = { '1796414185.088795793': '0.0.11733842', '1796413892.063104208': '0.0.11733790', '1796413889.002959123': '0.0.11733789' };
      return fixture(`transactions-${byTs[`${m[1]}.${m[2]}`]}`);
    }
    throw new Error(`unexpected mirror path ${path}`);
  };
  return { calls, mirrorGet, observeName: async () => { throw new Error('not stubbed'); },
    observeAccount: async () => { throw new Error('not stubbed'); }, readMandate: async () => 180000n, ...overrides };
}
const registry = (deps = fakeDeps()) => createToolRegistry({ root, deps, now: () => NOW });

test('the registry has exactly the five read-only tools and no tool name suggests a write', () => {
  const names = registry().names();
  assert.deepEqual(names, ['list_runs', 'get_run', 'explain_decision', 'get_payee', 'get_mandate']);
  // word-wise: "get_payee" is a read of a payee, not the verb "pay"
  for (const name of names) for (const word of name.split('_')) assert.doesNotMatch(word, /^(pay|send|sign|cancel|schedule|transfer)$/, name);
  for (const d of registry().descriptors()) {
    assert.deepEqual(d.annotations, { readOnlyHint: true, openWorldHint: true });
    assert.equal(d.inputSchema.type, 'object');
    assert.equal(d.inputSchema.additionalProperties, false);
    assert.ok(d.description.length > 40);
  }
});

test('list_runs: newest first, counts by disposition, swap units', async () => {
  const out = await registry().call('list_runs', {});
  const cancelRun = out.runs.find(r => r.runId === 'run-20261204-195514-76a8');
  assert.deepEqual(cancelRun.counts, { PAY: 1, HOLD: 0, BLOCK: 0 });
  assert.equal(cancelRun.swapUnits, '60000');
  const mixed = out.runs.find(r => r.runId === 'run-20261204-194917-db6b');
  assert.deepEqual(mixed.counts, { PAY: 1, HOLD: 1, BLOCK: 1 });
  const times = out.runs.map(r => r.startedAt).filter(Boolean);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.equal(out.runs.at(-1).startedAt, null, 'the record without a start time sorts last');
});

test('get_run: live status per schedule from real mirror fixtures; BLOCK has none', async () => {
  const out = await registry().call('get_run', { runId: 'run-20261204-194917-db6b' });
  const [pay, hold, block] = out.rows;
  assert.equal(pay.live.state, 'paid');
  assert.equal(hold.live.state, 'expired-unsigned');
  assert.equal(block.live.state, 'not-scheduled');
  const cancelled = await registry().call('get_run', { runId: 'run-20261204-195514-76a8' });
  assert.equal(cancelled.rows[0].live.state, 'cancelled');
  assert.equal(cancelled.actions[0].type, 'cancel');
  const signed = await registry().call('get_run', { runId: 'run-20261204-195222-23d4' });
  assert.equal(signed.rows[0].live.state, 'paid');
});

test('get_run: a mirror failure on one schedule is reported as unavailable, never invented', async () => {
  const deps = fakeDeps({ mirrorGet: async () => { throw new Error('Hedera mirror HTTP 503'); } });
  const out = await registry(deps).call('get_run', { runId: 'run-20261204-195514-76a8' });
  assert.equal(out.rows[0].live.state, 'unavailable');
  assert.match(out.rows[0].live.error, /503/);
});

test('get_run: repeated calls inside the cache window do not hit the mirror again', async () => {
  const deps = fakeDeps(); const r = registry(deps);
  await r.call('get_run', { runId: 'run-20261204-195514-76a8' });
  const first = deps.calls.length;
  await r.call('get_run', { runId: 'run-20261204-195514-76a8' });
  assert.equal(deps.calls.length, first);
});

test('input errors: bad type, bad format, unknown id, unknown argument, path-like run id', async () => {
  const r = registry();
  for (const [tool, args] of [['get_run', {}], ['get_run', { runId: 7 }], ['get_run', { runId: '../../config/payees' }],
    ['get_run', { runId: 'nope-nope-nope' }], ['get_run', { runId: 'x', extra: 1 }], ['explain_decision', { invoiceId: 'x'.repeat(200) }],
    ['explain_decision', { invoiceId: 'nope-nope-1' }], ['get_payee', { name: 'evil.payrun.eth' }], ['get_payee', {}], ['list_runs', { a: 1 }]]) {
    await assert.rejects(r.call(tool, args), ToolInputError, `${tool} ${JSON.stringify(args)}`);
  }
});

test('explain_decision: row, reason, evidence at decision time, verification links', async () => {
  const out = await registry().call('explain_decision', { invoiceId: 'run-20261204-195514-76a8-1' });
  assert.equal(out.decision, 'PAY');
  assert.equal(out.payee, 'dev.payrun.eth');
  assert.equal(out.required.display, '0.06');
  assert.equal(out.modelOverridden, false);
  assert.equal(out.payeeEvidenceAtDecision.changeAuthor, 'owner');
  assert.equal(out.limitChecks.aboveApprovalThreshold, false);
  assert.match(out.verification.ensAddressChange, /^https:\/\/sepolia\.etherscan\.io\/tx\/0x56e642/);
  assert.equal(out.verification.schedule, 'https://hashscan.io/testnet/schedule/0.0.11733908');
  assert.equal(out.verification.auditTopic, 'https://hashscan.io/testnet/topic/0.0.11717624');
  assert.equal(out.laterActions[0].type, 'cancel');
  const blocked = await registry().call('explain_decision', { invoiceId: 'run-20261204-194917-db6b-3' });
  assert.equal(blocked.decision, 'BLOCK');
  assert.equal(blocked.verification.schedule, null);
});

test('get_payee: live ENS read plus Hedera facts; a Hedera failure does not hide the ENS answer', async () => {
  const ens = { name: 'dev.payrun.eth', address: '0x66c9e539683c3673f14820d6e6b5054a89402072', preference: '0x0001', tokenMatches: true,
    changeAuthor: 'owner', secondsSinceChange: 12, hash: '0x' + 'ab'.repeat(32), blockNumber: '12345', observedAt: 1796414300 };
  const ok = registry(fakeDeps({ observeName: async arg => { assert.equal(arg.name, 'dev.payrun.eth'); assert.equal(typeof arg.firstBlock, 'bigint'); return ens; },
    observeAccount: async () => ({ accountId: '0.0.11713647', accountAgeSeconds: 100, priorTransfers: 2, historySample: 25 }) }));
  const out = await ok.call('get_payee', { name: 'dev.payrun.eth' });
  assert.equal(out.ens.lastAddressChange.signedBy, 'owner');
  assert.equal(out.hedera.accountId, '0.0.11713647');
  assert.equal(out.observedAt, '2026-12-04T19:58:20Z');
  const partial = registry(fakeDeps({ observeName: async () => ens, observeAccount: async () => { throw new Error('mirror down'); } }));
  const out2 = await partial.call('get_payee', { name: 'dev.payrun.eth' });
  assert.match(out2.hedera.error, /mirror down/);
  assert.equal(out2.ens.address, ens.address);
  const dead = registry(fakeDeps({ observeName: async () => { throw new Error('RPC timeout'); } }));
  await assert.rejects(dead.call('get_payee', { name: 'dev.payrun.eth' }), /RPC timeout/);
});

test('get_mandate: units, decimals and display value', async () => {
  const out = await registry(fakeDeps({ readMandate: async () => 1234567n })).call('get_mandate', {});
  assert.deepEqual(out.remaining, { units: '1234567', decimals: 6, display: '1.234567' });
  assert.equal(out.spender, HEDERA.treasury);
  assert.equal(formatUnits('60000'), '0.06');
  assert.equal(formatUnits('0'), '0');
  assert.equal(formatUnits('1000000'), '1');
});

test('server constants match the hedera block of every public run record', () => {
  const dir = new URL('../web/data/runs/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json');
  assert.ok(files.length >= 4);
  for (const f of files) {
    const h = JSON.parse(readFileSync(new URL(f, dir), 'utf8')).hedera;
    for (const key of ['token', 'tokenDecimals', 'owner', 'treasury', 'topic']) assert.equal(h[key], HEDERA[key], `${f} ${key}`);
  }
});

test('no server module can sign or send: no import of the signing factory, no key env', () => {
  for (const f of readdirSync(new URL('.', import.meta.url)).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'smoke.mjs')) {
    const text = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /makeHederaActions|PrivateKey|privateKeyToAccount|process\.env\.[A-Z_]*(KEY|SECRET|TOKEN)/, f);
  }
});
