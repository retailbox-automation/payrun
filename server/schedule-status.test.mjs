import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveScheduleStatus, pickScheduledRow, wholeSeconds } from './schedule-status.mjs';

const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const NOW = 1796414300;

test('signed HOLD that executed with SUCCESS is paid, with the token transfer to the payee', () => {
  const status = deriveScheduleStatus({ schedule: fixture('schedule-0.0.11733842'),
    executedRow: pickScheduledRow(fixture('transactions-0.0.11733842').transactions), mode: 'owner', nowSeconds: NOW });
  assert.equal(status.state, 'paid');
  assert.equal(status.resultCode, 'SUCCESS');
  assert.deepEqual(status.transfers, [{ account: '0.0.11713633', amount: '-100000' }, { account: '0.0.11733784', amount: '100000' }]);
});

test('deleted schedule is cancelled, whatever else the row says', () => {
  const status = deriveScheduleStatus({ schedule: fixture('schedule-0.0.11733908'), executedRow: null, mode: 'allowance', nowSeconds: NOW });
  assert.equal(status.state, 'cancelled');
});

test('unsigned HOLD that attempted execution is expired-unsigned, not paid', () => {
  const status = deriveScheduleStatus({ schedule: fixture('schedule-0.0.11733790'),
    executedRow: pickScheduledRow(fixture('transactions-0.0.11733790').transactions), mode: 'owner', nowSeconds: NOW });
  assert.equal(status.state, 'expired-unsigned');
  assert.equal(status.resultCode, 'INVALID_SIGNATURE');
  assert.equal(status.transfers, undefined);
});

test('executed_timestamp alone never means success', () => {
  const schedule = fixture('schedule-0.0.11733842');
  assert.equal(deriveScheduleStatus({ schedule, executedRow: null, mode: 'owner', nowSeconds: NOW }).state, 'executed-unconfirmed');
  const plain = { ...fixture('transactions-0.0.11733842').transactions[0], scheduled: false };
  assert.equal(deriveScheduleStatus({ schedule, executedRow: plain, mode: 'owner', nowSeconds: NOW }).state, 'executed-unconfirmed');
});

test('any other result code is shown as is', () => {
  const row = { ...fixture('transactions-0.0.11733842').transactions[0], result: 'INSUFFICIENT_TOKEN_BALANCE' };
  const status = deriveScheduleStatus({ schedule: fixture('schedule-0.0.11733842'), executedRow: row, mode: 'allowance', nowSeconds: NOW });
  assert.equal(status.state, 'failed');
  assert.equal(status.resultCode, 'INSUFFICIENT_TOKEN_BALANCE');
});

test('not executed and not expired: waiting, with the seconds left and what it waits for', () => {
  const schedule = { ...fixture('schedule-0.0.11733908'), deleted: false };
  const pay = deriveScheduleStatus({ schedule, executedRow: null, mode: 'allowance', nowSeconds: 1796414270 - 41 });
  assert.deepEqual([pay.state, pay.waitingFor, pay.secondsLeft], ['waiting', 'cancel-window-end', 41]);
  const hold = deriveScheduleStatus({ schedule, executedRow: null, mode: 'owner', nowSeconds: 1796414270 - 5 });
  assert.deepEqual([hold.state, hold.waitingFor], ['waiting', 'owner-signature']);
  const late = deriveScheduleStatus({ schedule, executedRow: null, mode: 'owner', nowSeconds: 1796414271 });
  assert.equal(late.state, 'expiry-pending');
});

test('malformed input is refused, not guessed', () => {
  assert.throws(() => deriveScheduleStatus({ schedule: null, nowSeconds: NOW }), TypeError);
  assert.equal(deriveScheduleStatus({ schedule: { schedule_id: '0.0.1', deleted: false, executed_timestamp: null, expiration_time: 'x' }, nowSeconds: NOW }).state, 'unknown');
  assert.equal(wholeSeconds('1796414185.321000000'), 1796414185);
  assert.equal(wholeSeconds('abc'), null);
  assert.equal(pickScheduledRow([{ scheduled: false }, { scheduled: true }, { scheduled: true }]), null);
});
