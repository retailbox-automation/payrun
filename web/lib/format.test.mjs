import test from 'node:test';
import assert from 'node:assert/strict';
import { formatUnits, formatDuration, timeAgo, formatCountdown, shortHex, formatUtc, NOT_RECORDED } from './format.mjs';

test('formatUnits is exact and keeps two decimals', () => {
  assert.equal(formatUnits('50000', 6), '0.05');
  assert.equal(formatUnits('1259109', 6), '1.259109');
  assert.equal(formatUnits('1000000', 6), '1.00');
  assert.equal(formatUnits('250000000', 6), '250.00');
  assert.equal(formatUnits('1234567890123', 6), '1,234,567.890123');
  assert.equal(formatUnits('0', 6), '0.00');
  assert.equal(formatUnits('5', 6), '0.000005');
  assert.equal(formatUnits('12', 0), '12');
});
test('formatUnits never invents a value', () => {
  assert.equal(formatUnits(null, 6), NOT_RECORDED);
  assert.equal(formatUnits(undefined, 6), NOT_RECORDED);
  assert.equal(formatUnits('abc', 6), NOT_RECORDED);
  assert.equal(formatUnits('-5', 6), NOT_RECORDED);
  assert.equal(formatUnits('5', null), NOT_RECORDED);
});
test('formatDuration / timeAgo', () => {
  assert.equal(formatDuration(35), '35 s');
  assert.equal(formatDuration(250), '4 min 10 s');
  assert.equal(formatDuration(7500), '2 h 5 min');
  assert.equal(formatDuration(7200), '2 h');
  assert.equal(formatDuration(90000), '1 d 1 h');
  assert.equal(formatDuration(-1), NOT_RECORDED);
  assert.equal(formatDuration(NaN), NOT_RECORDED);
  assert.equal(timeAgo(2), 'just now');
  assert.equal(timeAgo(240), '4 min 0 s ago');
  assert.equal(timeAgo(null), NOT_RECORDED);
  assert.equal(timeAgo(-10), 'in the future');
});
test('formatCountdown', () => {
  assert.equal(formatCountdown(598.2), '09:59');
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(-4), '00:00');
  assert.equal(formatCountdown(3725), '1:02:05');
  assert.equal(formatCountdown(undefined), NOT_RECORDED);
});
test('shortHex / formatUtc', () => {
  assert.equal(shortHex('0xe6838351700f73db143dfa6bb66b14200907b9d5'), '0xe683…b9d5');
  assert.equal(shortHex(null), NOT_RECORDED);
  assert.equal(formatUtc(1796325501113), '2026-12-03 19:18:21 UTC');
  assert.equal(formatUtc(null), NOT_RECORDED);
});
