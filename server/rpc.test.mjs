import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc, PROTOCOL_VERSIONS, ERR } from './rpc.mjs';
import { ToolInputError } from './tools.mjs';

const descriptor = { name: 'echo', title: 'Echo', description: 'x', inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: true } };
const registry = (call = async () => ({ hello: 'world' })) => ({ descriptors: () => [descriptor], has: n => n === 'echo', call });
const rpc = (message, extra = {}) => handleRpc(message, { registry: registry(), ...extra });
const req = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });

test('initialize: protocol version, tools capability, server info, read-only instructions', async () => {
  const { status, body } = await rpc(req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }));
  assert.equal(status, 200);
  assert.equal(body.id, 1);
  assert.equal(body.result.protocolVersion, '2025-06-18');
  assert.deepEqual(body.result.capabilities, { tools: {} });
  assert.equal(body.result.serverInfo.name, 'payrun-treasury');
  assert.match(body.result.instructions, /read-only/);
  assert.match(body.result.instructions, /testnet-only/);
});

test('initialize negotiates: an older supported version is echoed, an unknown one gets our latest', async () => {
  assert.equal((await rpc(req('initialize', { protocolVersion: '2024-11-05' }))).body.result.protocolVersion, '2024-11-05');
  assert.equal((await rpc(req('initialize', { protocolVersion: '1999-01-01' }))).body.result.protocolVersion, PROTOCOL_VERSIONS[0]);
  assert.equal((await rpc(req('initialize', {}))).body.error.code, ERR.invalidParams);
  assert.equal((await rpc(req('initialize'))).body.error.code, ERR.invalidParams);
});

test('notifications get 202 and no body; ping gets {}', async () => {
  assert.deepEqual(await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }), { status: 202, body: null });
  assert.deepEqual(await rpc({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }), { status: 202, body: null });
  assert.deepEqual((await rpc(req('ping'))).body, { jsonrpc: '2.0', id: 1, result: {} });
});

test('tools/list returns the registry descriptors with read-only annotations', async () => {
  const { body } = await rpc(req('tools/list'));
  assert.deepEqual(body.result.tools, [descriptor]);
  assert.deepEqual(body.result.tools[0].annotations, { readOnlyHint: true, openWorldHint: true });
});

test('tools/call: text content and structuredContent carry the same object', async () => {
  const { body } = await rpc(req('tools/call', { name: 'echo', arguments: {} }, 'abc'));
  assert.equal(body.id, 'abc');
  assert.deepEqual(JSON.parse(body.result.content[0].text), { hello: 'world' });
  assert.deepEqual(body.result.structuredContent, { hello: 'world' });
  assert.equal(body.result.isError, undefined);
});

test('tools/call: bad input and upstream failures are tool errors (isError), never stack traces', async () => {
  const input = await handleRpc(req('tools/call', { name: 'echo' }), { registry: registry(async () => { throw new ToolInputError('missing required argument "x"'); }) });
  assert.equal(input.body.result.isError, true);
  assert.match(input.body.result.content[0].text, /missing required argument/);
  const upstream = await handleRpc(req('tools/call', { name: 'echo' }), { registry: registry(async () => { const e = new Error('RPC down\n    at secret/stack.mjs:1:1'); throw e; }) });
  assert.equal(upstream.body.result.isError, true);
  assert.match(upstream.body.result.content[0].text, /upstream read failed: RPC down/);
  assert.doesNotMatch(JSON.stringify(upstream.body), /stack\.mjs|\bat /);
});

test('tools/call: a hung upstream becomes a timeout tool error', async () => {
  const slow = registry(() => new Promise(() => {}));
  const { body } = await handleRpc(req('tools/call', { name: 'echo' }), { registry: slow, toolTimeoutMs: 30 });
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /timed out/);
});

test('protocol errors: unknown tool and params problems are -32602, unknown method is -32601', async () => {
  assert.equal((await rpc(req('tools/call', { name: 'nope' }))).body.error.code, ERR.invalidParams);
  assert.equal((await rpc(req('tools/call', {}))).body.error.code, ERR.invalidParams);
  assert.equal((await rpc(req('tools/call', 'x'))).body.error.code, ERR.invalidParams);
  const unknown = await rpc(req('resources/list'));
  assert.equal(unknown.body.error.code, ERR.methodNotFound);
  assert.equal(unknown.body.id, 1);
});

test('invalid requests: batch, wrong version, missing method, bad id', async () => {
  assert.equal((await rpc([req('ping')])).body.error.code, ERR.invalidRequest);
  assert.equal((await rpc({ jsonrpc: '1.0', id: 1, method: 'ping' })).body.error.code, ERR.invalidRequest);
  assert.equal((await rpc('ping')).body.error.code, ERR.invalidRequest);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1 })).body.error.code, ERR.invalidRequest);
  assert.equal((await rpc({ jsonrpc: '2.0', id: {}, method: 'ping' })).body.error.code, ERR.invalidRequest);
  assert.deepEqual(await rpc({ jsonrpc: '2.0', id: 1, result: {} }), { status: 202, body: null });
});
