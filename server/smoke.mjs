// Reusable smoke test for a running Pay Run server (local or deployed): node server/smoke.mjs <baseUrl>
// Read-only: it only sends GET requests and read-only MCP tool calls. Prints PASS/FAIL per check, exits 1 on any FAIL.
import http from 'node:http';
import https from 'node:https';
import assert from 'node:assert/strict';

const base = new URL(process.argv[2] ?? 'http://127.0.0.1:8080');
const client = base.protocol === 'https:' ? https : http;

// node:http with the path exactly as given: fetch() and curl would normalise "/../" away and hide a traversal bug.
const raw = (path, { method = 'GET', body, headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = client.request({ hostname: base.hostname, port: base.port || undefined, method, path, headers, timeout: 60_000 }, res => {
    const chunks = []; res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
  });
  req.on('timeout', () => req.destroy(new Error('request timed out')));
  req.on('error', reject);
  if (body !== undefined) req.write(body);
  req.end();
});
let nextId = 1;
const rpc = async (method, params) => {
  const body = JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, ...(params === undefined ? {} : { params }) });
  const r = await raw('/mcp', { method: 'POST', body, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } });
  return { ...r, json: r.text ? JSON.parse(r.text) : null };
};
const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).json;

let failed = 0, passed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (error) { failed++; console.log(`FAIL ${name}: ${String(error.message).split('\n')[0].slice(0, 300)}`); }
}
const okResult = reply => { assert.ok(reply.result, `expected a result, got ${JSON.stringify(reply.error ?? reply).slice(0, 200)}`); assert.notEqual(reply.result.isError, true, reply.result.content?.[0]?.text?.slice(0, 200)); return reply.result.structuredContent; };

let tools = [];
let runIds = [];

await check('GET /healthz', async () => {
  const r = await raw('/healthz'); assert.equal(r.status, 200); assert.deepEqual(JSON.parse(r.text), { ok: true });
});
await check('initialize: version, tools capability, serverInfo, read-only instructions', async () => {
  const { status, json } = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'payrun-smoke', version: '1' } });
  assert.equal(status, 200); assert.equal(json.result.protocolVersion, '2025-06-18');
  assert.deepEqual(json.result.capabilities, { tools: {} }); assert.equal(json.result.serverInfo.name, 'payrun-treasury');
  assert.match(json.result.instructions, /read-only/); assert.match(json.result.instructions, /testnet-only/);
});
await check('notifications/initialized -> 202, no body', async () => {
  const r = await raw('/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), headers: { 'content-type': 'application/json' } });
  assert.equal(r.status, 202); assert.equal(r.text, '');
});
await check('ping -> {}', async () => assert.deepEqual((await rpc('ping')).json.result, {}));
await check('tools/list: five tools, JSON Schema inputs, readOnlyHint + openWorldHint', async () => {
  tools = (await rpc('tools/list')).json.result.tools;
  assert.deepEqual(tools.map(t => t.name), ['list_runs', 'get_run', 'explain_decision', 'get_payee', 'get_mandate']);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, 'object'); assert.ok(t.description.length > 40);
    assert.deepEqual(t.annotations, { readOnlyHint: true, openWorldHint: true });
  }
});
await check('no tool name contains pay|send|sign|cancel|schedule|transfer (the read noun "payee" is allowed)', async () => {
  assert.ok(tools.length === 5, 'tools/list did not run');
  for (const t of tools) assert.doesNotMatch(t.name.replace(/payee/g, ''), /pay|send|sign|cancel|schedule|transfer/i, t.name);
});
await check('GET /data/runs/index.json lists run ids', async () => {
  const r = await raw('/data/runs/index.json'); assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'public, max-age=10');
  runIds = JSON.parse(r.text).runs; assert.ok(runIds.length >= 1);
});
await check('tools/call list_runs: newest first, counts by disposition', async () => {
  const out = okResult(await call('list_runs'));
  assert.ok(out.count >= 1); assert.ok(out.runs.every(r => r.counts && 'PAY' in r.counts && 'HOLD' in r.counts && 'BLOCK' in r.counts));
});
let runRows = [];
await check('tools/call get_run (newest id from index.json): record + LIVE schedule status from the mirror', async () => {
  const out = okResult(await call('get_run', { runId: runIds[0] }));
  assert.equal(out.runId, runIds[0]); runRows = out.rows;
  const scheduled = runRows.filter(r => r.payout);
  assert.ok(scheduled.length >= 1, 'newest run has no scheduled row');
  for (const row of scheduled) assert.ok(['cancelled', 'waiting', 'paid', 'expired-unsigned', 'failed', 'expiry-pending'].includes(row.live.state), `live state ${row.live.state}: ${row.live.error ?? ''}`);
});
await check('tools/call explain_decision: reason, evidence, verification links', async () => {
  const row = runRows[0]; assert.ok(row, 'get_run did not run');
  const out = okResult(await call('explain_decision', { invoiceId: row.id }));
  assert.equal(out.decision, row.disposition); assert.ok(out.reason.length > 3); assert.match(out.verification.auditTopic, /^https:\/\/hashscan\.io\/testnet\/topic\//);
});
await check('tools/call get_payee: LIVE ENS read on Sepolia + Hedera account facts', async () => {
  const name = tools.find(t => t.name === 'get_payee').inputSchema.properties.name.enum[0];
  const out = okResult(await call('get_payee', { name }));
  assert.equal(out.name, name); assert.match(out.ens.address, /^0x[0-9a-fA-F]{40}$/); assert.equal(typeof out.ens.tokenMatches, 'boolean');
  assert.ok(['agent', 'owner', 'unknown'].includes(out.ens.lastAddressChange.signedBy)); assert.ok(Number.isInteger(out.ens.lastAddressChange.secondsAgo));
  assert.ok(out.hedera.accountId, `hedera: ${JSON.stringify(out.hedera)}`);
});
await check('tools/call get_mandate: LIVE allowance with units and 6 decimals', async () => {
  const out = okResult(await call('get_mandate'));
  assert.match(out.remaining.units, /^\d+$/); assert.equal(out.remaining.decimals, 6); assert.equal(out.token, '0.0.5449');
});
await check('bad arguments are tool errors (isError), not crashes or stack traces', async () => {
  for (const [name, args] of [['get_run', { runId: '../../etc/passwd' }], ['get_run', {}], ['get_run', { runId: 5 }], ['get_payee', { name: 'evil.eth' }],
    ['explain_decision', { invoiceId: 'x'.repeat(500) }], ['list_runs', { surprise: true }]]) {
    const reply = await call(name, args);
    assert.equal(reply.result?.isError, true, `${name} ${JSON.stringify(args).slice(0, 60)} -> ${JSON.stringify(reply).slice(0, 160)}`);
    assert.doesNotMatch(JSON.stringify(reply), /\.mjs|node_modules|\n\s+at /);
  }
});
await check('protocol errors: unknown tool -32602, unknown method -32601, batch -32600', async () => {
  assert.equal((await call('transfer_funds', {})).error.code, -32602);
  assert.equal((await rpc('resources/list')).json.error.code, -32601);
  const batch = await raw('/mcp', { method: 'POST', body: '[{"jsonrpc":"2.0","id":1,"method":"ping"}]', headers: { 'content-type': 'application/json' } });
  assert.equal(JSON.parse(batch.text).error.code, -32600);
});
await check('GET /mcp -> 405 with an explanation', async () => {
  const r = await raw('/mcp'); assert.equal(r.status, 405); assert.match(JSON.parse(r.text).error, /POST/);
});
await check('GET / -> 200 HTML with security headers', async () => {
  const r = await raw('/'); assert.equal(r.status, 200); assert.match(r.headers['content-type'], /^text\/html/);
  assert.match(r.headers['content-security-policy'], /connect-src[^;]*testnet\.mirrornode\.hedera\.com[^;]*ethereum-sepolia-rpc\.publicnode\.com/);
  assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.equal(r.headers['referrer-policy'], 'no-referrer');
});
await check('GET /.well-known/agent.json: card whose skills equal the MCP tools', async () => {
  const r = await raw('/.well-known/agent.json'); assert.equal(r.status, 200);
  const card = JSON.parse(r.text);
  assert.match(card.url, /\/mcp$/); assert.equal(card.capabilities.readOnly, true);
  assert.deepEqual(card.skills.map(s => s.id), tools.map(t => t.name));
});
await check('path traversal is 404: /../config/payees.json and encoded variants', async () => {
  for (const path of ['/../config/payees.json', '/%2e%2e/config/payees.json', '/..%2fconfig%2fpayees.json', '/data/../../config/payees.json', '/..%5cconfig%5cpayees.json']) {
    const r = await raw(path); assert.equal(r.status, 404, `${path} -> ${r.status}`); assert.doesNotMatch(r.text, /payrun\.payees|firstBlock/);
  }
});

console.log(`\n${passed} passed, ${failed} failed (${base.origin})`);
process.exit(failed ? 1 : 0);
