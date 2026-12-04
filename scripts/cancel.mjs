// Treasury cancels one scheduled payout inside its window (ScheduleDelete; the treasury key is the schedule's admin key).
//   node scripts/cancel.mjs <scheduleId> <reason> --write
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeHederaActions } from '../src/hedera-actions.mjs';
import { recordAction } from '../src/run-actions.mjs';
const [scheduleId, reason, flag] = process.argv.slice(2);
assert.equal(flag, '--write', 'pass --write to send a testnet transaction');
assert.match(reason ?? '', /^[a-z-]{3,40}$/, 'reason: short-kebab-case');
const actions = await makeHederaActions({ testnetConfirmed: true, treasurySecret: process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY,
  topic: '0.0.11717624', revalidate: async () => false, onTx: x => console.log(JSON.stringify(x)) });
try {
  const done = await actions.cancel(scheduleId);
  const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const tx = done.txId.replace(/^(0\.0\.\d+)@(\d+)\.(\d+)$/, (_, a, s, n) => `${a}-${s}-${n.padStart(9, '0')}`);
  console.log(JSON.stringify({ step: 'cancelled', scheduleId, txId: tx, reason,
    file: recordAction(fileURLToPath(new URL('../web/data/runs', import.meta.url)), { type: 'cancel', scheduleId, txId: tx, reason, at }) }));
} finally { actions.close(); }
