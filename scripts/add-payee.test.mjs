import test from 'node:test';
import assert from 'node:assert/strict';
import { payeePlan } from './add-payee.mjs';

test('план получателя: только его два ключа, ENSIP-31 для токена 0.0.5449 и адрес Hedera testnet', () => {
  const plan = payeePlan('dev', '0x66C9E539683C3673F14820D6E6B5054A89402072');
  assert.equal(plan.name, 'dev.payrun.eth');
  assert.deepEqual(plan.setters.map(([m]) => m), ['setData', 'setAddress']);
  assert.equal(plan.setters[0][1][1], 'payment-preference');
  assert.equal(plan.setters[0][1][2], '0x00010000020128140000000000000000000000000000000000001549');
  assert.equal(plan.setters[1][1][1], 2147483944n);
  assert.equal(plan.setters[1][1][2], '0x66c9e539683c3673f14820d6e6b5054a89402072');
});
test('план получателя отклоняет чужие метки и не-EVM адреса', () => {
  assert.throws(() => payeePlan('Dev', '0x66c9e539683c3673f14820d6e6b5054a89402072'));
  assert.throws(() => payeePlan('dev.evil', '0x66c9e539683c3673f14820d6e6b5054a89402072'));
  assert.throws(() => payeePlan('dev', '0.0.11713647'));
});
