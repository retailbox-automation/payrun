import test from 'node:test';
import assert from 'node:assert/strict';
import * as h from './hedera-policy.mjs';
test('подпись допускается только на Hedera testnet и в пределах тестового бюджета', () => {
  assert.equal(typeof h.hip755Fees, 'function');
  assert.deepEqual(h.hip755Fees(296, 1_000_000_000_000n), { gas: 250_000n,maxFeePerGas:1_000_000_000_000n,maxPriorityFeePerGas:0n });
  assert.throws(() => h.hip755Fees(295, 1_000_000_000_000n), /testnet/);
  assert.throws(() => h.hip755Fees(296, 5_000_000_000_000n), /бюджет/);
});
