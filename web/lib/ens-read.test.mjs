import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, parseAbiParameters } from 'viem';
import { makeRpc, readPayeeRecords, readLastAddressChange, classifySigner } from './ens-read.mjs';

const RESOLVER = '0xeCA0A2a4120F149c6Cc9b770cc39f0E8169df7aa';
const AGENT = '0x9502fe1EDD3E9E5047DB2e846189e2FcBe39E644';
const OWNER = '0xa10162AaB281754bb7017248cb6209CF69e1FCA6';
const ADDR = '0xe6838351700f73db143dfa6bb66b14200907b9d5';
const PREF = '0x00010000020128140000000000000000000000000000000000001549';
const payee = { resolver: RESOLVER, agent: AGENT, owner: OWNER, addressUpdatedTopic: '0xtopic',
  calls: { addr: '0xADDR', preference: '0xPREF', recordId: '0xREC' } };
const resolveOf = (value, resolver = RESOLVER) => encodeAbiParameters(parseAbiParameters('bytes, address'),
  [encodeAbiParameters(parseAbiParameters('bytes'), [value]), resolver]);

function fakeRpc(handlers) {
  return async (method, params) => {
    const h = handlers[method];
    if (!h) throw new Error('unexpected ' + method);
    return h(params);
  };
}

test('readPayeeRecords reads addr and preference through the Universal Resolver', async () => {
  const rpc = fakeRpc({ eth_call: ([{ to, data }]) => { assert.equal(to, '0xUR'); return data === '0xADDR' ? resolveOf(ADDR) : resolveOf(PREF); } });
  const r = await readPayeeRecords(rpc, payee, '0xUR');
  assert.equal(r.address, ADDR);
  assert.equal(r.preference, PREF);
});
test('readPayeeRecords refuses an answer from the wrong resolver', async () => {
  const rpc = fakeRpc({ eth_call: () => resolveOf(ADDR, '0x1111111111111111111111111111111111111111') });
  await assert.rejects(readPayeeRecords(rpc, payee, '0xUR'), /different resolver/);
});
test('readPayeeRecords: unset records are null, not invented', async () => {
  const rpc = fakeRpc({ eth_call: () => resolveOf('0x') });
  const r = await readPayeeRecords(rpc, payee, '0xUR');
  assert.equal(r.address, null);
  assert.equal(r.preference, null);
});
test('readLastAddressChange picks the newest Hedera-testnet AddressUpdated and reads its signer + time', async () => {
  const data = (coin) => encodeAbiParameters(parseAbiParameters('uint256, bytes'), [coin, ADDR]);
  const logs = [
    { data: data(2147483944n), blockNumber: '0x10', logIndex: '0x1', transactionHash: '0xold', blockHash: '0xbo' },
    { data: data(2147483944n), blockNumber: '0x20', logIndex: '0x0', transactionHash: '0xnew', blockHash: '0xbn' },
    { data: data(60n), blockNumber: '0x30', logIndex: '0x0', transactionHash: '0xeth', blockHash: '0xbe' }, // other coin type
  ];
  const seen = [];
  const rpc = fakeRpc({
    eth_call: () => '0x' + (7n).toString(16).padStart(64, '0'),
    eth_getTransactionByHash: ([h]) => { seen.push(h); return { from: AGENT, to: RESOLVER, blockNumber: '0x10' }; },
    eth_getLogs: ([f]) => { assert.equal(f.address, RESOLVER); assert.equal(f.fromBlock, '0x10'); assert.equal(f.topics[1], '0x' + '7'.padStart(64, '0')); return logs; },
    eth_getBlockByHash: ([h]) => { assert.equal(h, '0xbn'); return { timestamp: '0x' + (1796323992).toString(16) }; },
  });
  const c = await readLastAddressChange(rpc, payee, '0xhint');
  assert.equal(c.txHash, '0xnew');
  assert.equal(c.blockNumber, 0x20);
  assert.equal(c.timeMs, 1796323992000);
  assert.equal(classifySigner(c, payee), 'agent');
});
test('readLastAddressChange returns null when there is no such event', async () => {
  const rpc = fakeRpc({ eth_call: () => '0x' + '00'.repeat(31) + '01', eth_getLogs: () => [] });
  assert.equal(await readLastAddressChange(rpc, payee, null), null);
});
test('classifySigner: owner, agent, stranger, wrong target', () => {
  assert.equal(classifySigner({ from: OWNER.toLowerCase(), to: RESOLVER }, payee), 'owner');
  assert.equal(classifySigner({ from: AGENT, to: RESOLVER.toLowerCase() }, payee), 'agent');
  assert.equal(classifySigner({ from: '0x2222222222222222222222222222222222222222', to: RESOLVER }, payee), 'unknown');
  assert.equal(classifySigner({ from: AGENT, to: '0x3333333333333333333333333333333333333333' }, payee), 'unknown');
});
test('makeRpc surfaces HTTP and JSON-RPC errors', async () => {
  const bad = makeRpc('http://x', async () => ({ ok: false, status: 503 }));
  await assert.rejects(bad('eth_chainId', []), /HTTP 503/);
  const err = makeRpc('http://x', async () => ({ ok: true, json: async () => ({ error: { message: 'nope' } }) }));
  await assert.rejects(err('eth_chainId', []), /nope/);
  const ok = makeRpc('http://x', async (_u, o) => ({ ok: true, json: async () => ({ result: JSON.parse(o.body).method }) }));
  assert.equal(await ok('eth_chainId', []), 'eth_chainId');
});
