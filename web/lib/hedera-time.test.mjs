import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTimestamp, timestampToMs, compareTimestamps, normalizeTxId } from './hedera-time.mjs';

test('timestamps', () => {
  assert.deepEqual(parseTimestamp('1796325501.316000000'), { seconds: 1796325501, nanos: 316000000 });
  assert.equal(timestampToMs('1796325501.316000000'), 1796325501316);
  assert.equal(timestampToMs('1796325501.5'), 1796325501500); // short nanos are right-padded
  assert.equal(timestampToMs(null), null);
  assert.equal(timestampToMs('abc'), null);
});
test('compareTimestamps is nanosecond exact', () => {
  assert.equal(compareTimestamps('1.000000001', '1.000000002'), -1);
  assert.equal(compareTimestamps('2.0', '1.999999999'), 1);
  assert.equal(compareTimestamps('1796325501.113339539', '1796325501.113339539'), 0);
  assert.equal(compareTimestamps('x', '1.1'), null);
});
test('normalizeTxId', () => {
  assert.equal(normalizeTxId('0.0.11713644@1796324679.817426770'), '0.0.11713644-1796324679-817426770');
  assert.equal(normalizeTxId('0.0.11713644-1796325405-022801469'), '0.0.11713644-1796325405-022801469');
  assert.equal(normalizeTxId('0.0.1@5.12'), '0.0.1-5-000000012');
  assert.equal(normalizeTxId(null), null);
  assert.equal(normalizeTxId('garbage'), null);
});
