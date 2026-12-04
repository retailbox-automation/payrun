import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedOutcome } from './verify-hedera.mjs';
const row = (disposition, id = '0.0.9') => ({ disposition, payout: disposition === 'BLOCK' ? null : { scheduleId: id } });
test('ожидаемый исход: PAY платит, HOLD без подписи истекает, с подписью платит, отмена и BLOCK — без перевода', () => {
  assert.equal(expectedOutcome(row('PAY'), []), 'paid');
  assert.equal(expectedOutcome(row('HOLD'), []), 'expired-unsigned');
  assert.equal(expectedOutcome(row('HOLD'), [{ type: 'owner-sign', scheduleId: '0.0.9' }]), 'paid');
  assert.equal(expectedOutcome(row('HOLD'), [{ type: 'owner-sign', scheduleId: '0.0.8' }]), 'expired-unsigned');
  assert.equal(expectedOutcome(row('PAY'), [{ type: 'cancel', scheduleId: '0.0.9' }]), 'cancelled');
  assert.equal(expectedOutcome(row('BLOCK'), []), 'not-scheduled');
});
