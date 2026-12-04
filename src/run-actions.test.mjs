import test from 'node:test';
import assert from 'node:assert/strict';
import { appendAction } from './run-actions.mjs';
const rec = { rows: [{ payout: { scheduleId: '0.0.9' } }, { payout: null }], actions: [] };
test('действие пишется только в прогон, которому принадлежит расписание, без дублей', () => {
  const a = { type: 'owner-sign', scheduleId: '0.0.9', evmTx: '0x1', at: 't1' };
  const once = appendAction(rec, a);
  assert.equal(once.actions.length, 1);
  assert.equal(appendAction(once, { ...a, evmTx: '0x2' }).actions.length, 1);
  assert.equal(appendAction(rec, { ...a, scheduleId: '0.0.8' }), null);
});
