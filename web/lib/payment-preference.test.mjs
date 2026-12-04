import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePaymentPreference, describePaymentPreference } from './payment-preference.mjs';

const PREF = '0x00010000020128140000000000000000000000000000000000001549';

test('decodes the real payment-preference of design.payrun.eth', () => {
  const d = decodePaymentPreference(PREF);
  assert.equal(d.ok, true);
  assert.equal(d.chainId, 296n);
  assert.equal(d.hederaTestnet, true);
  assert.equal(d.hederaTokenId, '0.0.5449');
  assert.equal(d.address, '0x0000000000000000000000000000000000001549');
  assert.equal(describePaymentPreference(d, 'test USDC'), 'pays in test USDC 0.0.5449 on Hedera testnet');
});
test('a non-Hedera chain is reported as such, not as Hedera', () => {
  const sepoliaToken = '0x0001000003aa36a714' + 'ab'.repeat(20);
  const d = decodePaymentPreference(sepoliaToken);
  assert.equal(d.ok, true);
  assert.equal(d.chainId, 11155111n);
  assert.equal(d.hederaTestnet, false);
  assert.equal(d.hederaTokenId, undefined);
  assert.match(describePaymentPreference(d, 'x'), /eip155:11155111/);
});
test('non-long-zero Hedera address has no token id', () => {
  const d = decodePaymentPreference('0x0001000002012814' + 'ab'.repeat(20));
  assert.equal(d.hederaTestnet, true);
  assert.equal(d.hederaTokenId, undefined);
});
test('malformed values fail closed', () => {
  for (const bad of [null, undefined, '', '0x', '0x00', 'zz', '0x0002000002012814' + '11'.repeat(20),
    '0x0001000102012814' + '11'.repeat(20), '0x00010000020128' + '14' + '11'.repeat(19), PREF + '00']) {
    const d = decodePaymentPreference(bad);
    assert.equal(d.ok, false, String(bad));
    assert.match(describePaymentPreference(d), /payment preference/);
  }
});
