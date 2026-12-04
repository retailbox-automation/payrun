import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, parseAbiParameters } from 'viem';
import { decodeBytesResult, decodeResolveResult, decodeResolvedRecord, decodeUint, decodeAddressUpdatedData, sameHex } from './abi-decode.mjs';

const ADDR = '0xe6838351700f73db143dfa6bb66b14200907b9d5';
const RESOLVER = '0xeCA0A2a4120F149c6Cc9b770cc39f0E8169df7aa';
// Independent encoder (viem) so the hand-written decoder is checked against the real ABI.
const innerBytes = encodeAbiParameters(parseAbiParameters('bytes'), [ADDR]);
const resolveReturn = encodeAbiParameters(parseAbiParameters('bytes, address'), [innerBytes, RESOLVER]);

test('decodeBytesResult', () => assert.equal(decodeBytesResult(innerBytes), ADDR));
test('decodeResolveResult returns the inner call result and the resolver', () => {
  const { result, resolver } = decodeResolveResult(resolveReturn);
  assert.equal(result, innerBytes);
  assert.ok(sameHex(resolver, RESOLVER));
});
test('decodeResolvedRecord goes through both layers', () => {
  const r = decodeResolvedRecord(resolveReturn);
  assert.equal(r.value, ADDR);
  assert.ok(sameHex(r.resolver, RESOLVER));
});
test('empty record decodes to 0x', () => {
  const empty = encodeAbiParameters(parseAbiParameters('bytes'), ['0x']);
  const outer = encodeAbiParameters(parseAbiParameters('bytes, address'), [empty, RESOLVER]);
  assert.equal(decodeResolvedRecord(outer).value, '0x');
});
test('a payment-preference sized record (non-32-byte multiple) decodes', () => {
  const pref = '0x00010000020128140000000000000000000000000000000000001549';
  const inner = encodeAbiParameters(parseAbiParameters('bytes'), [pref]);
  const outer = encodeAbiParameters(parseAbiParameters('bytes, address'), [inner, RESOLVER]);
  assert.equal(decodeResolvedRecord(outer).value, pref);
});
test('decodeUint', () => assert.equal(decodeUint('0x' + (123n).toString(16).padStart(64, '0')), 123n));
test('decodeAddressUpdatedData', () => {
  const data = encodeAbiParameters(parseAbiParameters('uint256, bytes'), [2147483944n, ADDR]);
  assert.deepEqual(decodeAddressUpdatedData(data), { coinType: 2147483944n, addressBytes: ADDR });
});
test('truncated or non-hex input throws instead of guessing', () => {
  assert.throws(() => decodeBytesResult('0x1234'));
  assert.throws(() => decodeBytesResult('nothex'));
  assert.throws(() => decodeBytesResult(resolveReturn.slice(0, 100)));
  assert.throws(() => decodeResolveResult('0x'));
});
