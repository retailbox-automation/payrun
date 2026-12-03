import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as payment from './payment-record.mjs';

test('кодирует адрес Hedera testnet и предпочтение ERC-7930 с chain ID 296', () => {
  assert.equal(typeof payment.hederaTestnetAsset, 'function');
  assert.equal(payment.hederaTestnetCoinType, 2147483944n);
  assert.equal(payment.hederaTestnetAsset('0x0000000000000000000000000000000000001549'), '0x00010000020128140000000000000000000000000000000000001549');
  assert.throws(() => payment.hederaTestnetAsset('0x1234'), /20 байт/);
});
