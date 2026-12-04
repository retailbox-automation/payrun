import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeFunctionData, namehash, parseAbi } from 'viem';
import { buildConfig, buildPayee, inputFromRegistry } from '../../scripts/export-web-config.mjs';

const rel = (p) => new URL(p, import.meta.url);
const input = inputFromRegistry(JSON.parse(readFileSync(rel('../../config/payees.json'), 'utf8')));
const committed = JSON.parse(readFileSync(rel('../data/payees.json'), 'utf8'));

test('web/data/payees.json is exactly what the export script produces from config/payees.json', () => {
  assert.deepEqual(committed, JSON.parse(JSON.stringify(buildConfig(input))));
});
test('calldata decodes back to the DNS-wire name and the right inner call', () => {
  const p = committed.payees[0];
  const ur = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes, address)']);
  const outer = decodeFunctionData({ abi: ur, data: p.calls.addr });
  assert.equal(outer.args[0], p.wire);
  assert.equal(p.wire, '0x0664657369676e0670617972756e0365746800');
  const inner = decodeFunctionData({ abi: parseAbi(['function addr(bytes32 node, uint256 coinType) view returns (bytes)']), data: outer.args[1] });
  assert.equal(inner.args[0], namehash('design.payrun.eth'));
  assert.equal(inner.args[1], 2147483944n);
  const pref = decodeFunctionData({ abi: ur, data: p.calls.preference });
  const prefInner = decodeFunctionData({ abi: parseAbi(['function data(bytes32 node, string key) view returns (bytes)']), data: pref.args[1] });
  assert.equal(prefInner.args[1], 'payment-preference');
  assert.equal(p.node, namehash('design.payrun.eth'));
});
test('more payees need only an input entry; bad input fails loudly', () => {
  const more = buildConfig({ ...input, payees: [...input.payees, { ...input.payees[0], name: 'qa.payrun.eth' }] });
  assert.equal(more.payees.length, input.payees.length + 1);
  assert.equal(new Set(more.payees.map(p => p.calls.addr)).size, more.payees.length);
  assert.throws(() => buildPayee({ name: 'x.eth', resolver: 'nope', owner: input.payees[0].owner, agent: input.payees[0].agent }, input), /not an address/);
  assert.throws(() => buildPayee({ name: 'x.eth' }, input), /missing "resolver"/);
});
