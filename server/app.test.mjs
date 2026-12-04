import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildServer, listen } from './index.mjs';

const realRoot = fileURLToPath(new URL('..', import.meta.url));
const deps = { mirrorGet: async () => { throw new Error('offline'); }, observeName: async () => { throw new Error('offline'); },
  observeAccount: async () => { throw new Error('offline'); }, readMandate: async () => 180000n };

const raw = (port, { method = 'GET', path = '/', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, method, path, headers }, res => {
    const chunks = []; res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
  });
  req.on('error', reject);
  if (body !== undefined) req.write(body);
  req.end();
});
const rpc = (port, message, headers = {}) => raw(port, { method: 'POST', path: '/mcp', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(message) });

let tmp, main, mainPort, limited, limitedPort, site, sitePort;
before(async () => {
  main = buildServer({ deps, rootDir: realRoot, log: () => {} });
  mainPort = await listen(main, { port: 0, host: '127.0.0.1' });
  limited = buildServer({ deps, rootDir: realRoot, env: { PAYRUN_MCP_RPM: '3' }, log: () => {} });
  limitedPort = await listen(limited, { port: 0, host: '127.0.0.1' });
  // a site root with a real page, a symlink that points outside web/, and a secret next to it
  tmp = mkdtempSync(join(tmpdir(), 'payrun-site-'));
  mkdirSync(join(tmp, 'config')); cpSync(join(realRoot, 'config', 'payees.json'), join(tmp, 'config', 'payees.json'));
  mkdirSync(join(tmp, 'web', 'data', 'runs'), { recursive: true });
  writeFileSync(join(tmp, 'web', 'index.html'), '<!doctype html><title>demo</title>');
  writeFileSync(join(tmp, 'web', 'app.css'), 'body{}');
  writeFileSync(join(tmp, 'web', 'data', 'runs', 'index.json'), '{"schema":"payrun.run-index/1","runs":[]}');
  writeFileSync(join(tmp, 'secret.txt'), 'top secret');
  symlinkSync(join(tmp, 'secret.txt'), join(tmp, 'web', 'leak.txt'));
  site = buildServer({ deps, rootDir: tmp, log: () => {} });
  sitePort = await listen(site, { port: 0, host: '127.0.0.1' });
});
after(() => { for (const s of [main, limited, site]) s.close(); rmSync(tmp, { recursive: true, force: true }); });

test('GET / serves the demo page (or the placeholder where web/index.html is absent); headers are set on every response', async () => {
  const r = await raw(mainPort);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/html/);
  const { existsSync } = await import('node:fs');
  assert.match(r.text, existsSync(join(realRoot, 'web', 'index.html')) ? /<title>[^<]*Pay Run/ : /not on this branch yet/);
  assert.match(r.headers['content-security-policy'], /connect-src 'self' https:\/\/testnet\.mirrornode\.hedera\.com https:\/\/ethereum-sepolia-rpc\.publicnode\.com/);
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['referrer-policy'], 'no-referrer');
  const nf = await raw(mainPort, { path: '/nothing-here' });
  assert.equal(nf.status, 404);
  assert.equal(nf.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(JSON.parse(nf.text), { error: 'not found' });
});

test('static: real index.html, MIME types, short cache on data, HEAD, 405 on POST', async () => {
  const page = await raw(sitePort);
  assert.equal(page.status, 200); assert.match(page.text, /<title>demo/); assert.equal(page.headers['cache-control'], 'public, max-age=60');
  const css = await raw(sitePort, { path: '/app.css' });
  assert.match(css.headers['content-type'], /^text\/css/);
  const data = await raw(sitePort, { path: '/data/runs/index.json?x=1' });
  assert.match(data.headers['content-type'], /^application\/json/); assert.equal(data.headers['cache-control'], 'public, max-age=10');
  const head = await raw(sitePort, { method: 'HEAD', path: '/app.css' });
  assert.equal(head.status, 200); assert.equal(head.text, ''); assert.equal(head.headers['content-length'], '6');
  const post = await raw(sitePort, { method: 'POST', path: '/app.css', body: 'x' });
  assert.equal(post.status, 405); assert.equal(post.headers.allow, 'GET, HEAD');
});

test('path traversal over the wire is a 404, and never leaks config or a symlinked secret', async () => {
  for (const path of ['/../config/payees.json', '/..%2fconfig%2fpayees.json', '/%2e%2e/config/payees.json', '/data/../../config/payees.json',
    '/data/runs/..%2f..%2f..%2fconfig%2fpayees.json', '/%00', '/\\..\\config\\payees.json', '/leak.txt', '/..%5cconfig']) {
    for (const port of [mainPort, sitePort]) {
      const r = await raw(port, { path });
      assert.equal(r.status, 404, `${path} -> ${r.status}`);
      assert.doesNotMatch(r.text, /payrun\.payees|top secret|firstBlock/, path);
    }
  }
});

test('/healthz and the agent card (built from the same registry as tools/list)', async () => {
  assert.deepEqual(JSON.parse((await raw(mainPort, { path: '/healthz' })).text), { ok: true });
  const card = JSON.parse((await raw(mainPort, { path: '/.well-known/agent.json' })).text);
  const list = JSON.parse((await rpc(mainPort, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).text).result.tools;
  assert.deepEqual(card.skills.map(s => s.id), list.map(t => t.name));
  assert.deepEqual(card.skills.map(s => s.inputSchema), list.map(t => t.inputSchema));
  assert.equal(card.url, 'https://payrun.retailbox-automation.com/mcp');
  assert.equal(card.capabilities.readOnly, true);
});

test('/mcp: initialize, notification 202, GET 405, OPTIONS 204 with CORS', async () => {
  const init = await rpc(mainPort, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.status, 200); assert.match(init.headers['content-type'], /^application\/json/);
  assert.equal(JSON.parse(init.text).result.serverInfo.name, 'payrun-treasury');
  const note = await rpc(mainPort, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(note.status, 202); assert.equal(note.text, '');
  const get = await raw(mainPort, { path: '/mcp' });
  assert.equal(get.status, 405); assert.equal(get.headers.allow, 'POST, OPTIONS'); assert.match(JSON.parse(get.text).error, /stateless/);
  const opt = await raw(mainPort, { method: 'OPTIONS', path: '/mcp' });
  assert.equal(opt.status, 204); assert.equal(opt.headers['access-control-allow-origin'], '*');
});

test('/mcp: tools/call over HTTP returns content + structuredContent; upstream failure is a tool error', async () => {
  const ok = JSON.parse((await rpc(mainPort, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_mandate', arguments: {} } })).text);
  assert.equal(ok.result.structuredContent.remaining.units, '180000');
  const bad = JSON.parse((await rpc(mainPort, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_payee', arguments: { name: 'design.payrun.eth' } } })).text);
  assert.equal(bad.result.isError, true);
  assert.doesNotMatch(JSON.stringify(bad), /\.mjs|node_modules/);
  const input = JSON.parse((await rpc(mainPort, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_run', arguments: { runId: '../../x' } } })).text);
  assert.equal(input.result.isError, true);
});

test('/mcp: malformed JSON 400/-32700, batch rejected, body over 64 KB is 413, bad protocol header 400', async () => {
  const junk = await raw(mainPort, { method: 'POST', path: '/mcp', body: '{not json' });
  assert.equal(junk.status, 400); assert.equal(JSON.parse(junk.text).error.code, -32700);
  const batch = await raw(mainPort, { method: 'POST', path: '/mcp', body: '[{"jsonrpc":"2.0","id":1,"method":"ping"}]' });
  assert.equal(batch.status, 400); assert.equal(JSON.parse(batch.text).error.code, -32600);
  const big = await raw(mainPort, { method: 'POST', path: '/mcp', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70_000) } }) });
  assert.equal(big.status, 413);
  const version = await rpc(mainPort, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-protocol-version': '1999-01-01' });
  assert.equal(version.status, 400);
  const fine = await rpc(mainPort, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-protocol-version': '2025-06-18' });
  assert.equal(fine.status, 200);
});

test('/mcp rate limit: 429 JSON-RPC error with Retry-After; buckets follow the first X-Forwarded-For hop', async () => {
  const ping = xff => rpc(limitedPort, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'x-forwarded-for': xff });
  assert.deepEqual([await ping('198.51.100.1, 10.0.0.1'), await ping('198.51.100.1'), await ping('198.51.100.1')].map(r => r.status), [200, 200, 200]);
  const blocked = await ping('198.51.100.1, 10.9.9.9');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers['retry-after']) >= 1);
  assert.equal(JSON.parse(blocked.text).error.code, -32029);
  assert.equal((await ping('198.51.100.2')).status, 200, 'another client behind the proxy is not blocked');
  assert.equal((await raw(limitedPort, { path: '/healthz' })).status, 200, 'static and health are not rate limited');
});
