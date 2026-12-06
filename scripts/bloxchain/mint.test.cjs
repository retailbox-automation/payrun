// Offline test of the safety gate in mint.cjs (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const { gate } = require('./mint.cjs');
const good = { chainId: 11155111, official: true, distinct: 4, gas: 77348263n, blockLimit: 200000000n, maxGas: 100000000n, maxFee: 2n, balance: 200000000n, feeCap: 1000000000n };
test('Sepolia mint rejects mainnet, a changed template, duplicate roles, and an unaffordable fee', () => {
  assert.doesNotThrow(() => gate(good));
  for (const invalid of [{chainId:1},{official:false},{distinct:3},{gas:100000001n},{blockLimit:5n},{balance:0n},{feeCap:200n}]) assert.throws(() => gate({...good,...invalid}));
});
