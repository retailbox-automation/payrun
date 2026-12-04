import { compareTimestamps, timestampToMs } from './hedera-time.mjs';

/**
 * Live status of one scheduled transaction, derived from the mirror node (docs/RUN-RECORD.md).
 *
 * @param {object} p
 * @param {'allowance'|'owner'|null} p.mode  PAY (allowance) or HOLD (owner) as recorded in the run
 * @param {object} p.schedule   GET /schedules/{id}
 * @param {object|null} p.tx    the `scheduled: true` row from GET /transactions?timestamp={executed_timestamp}
 *                              (required once executed_timestamp is set)
 * @param {number} p.nowMs
 * @returns {{state:string, expiresInSeconds?:number, result?:string, transfers?:object[]}}
 *   state: waiting-pay | waiting-hold | awaiting-execution | paid | expired-unsigned | cancelled | failed | unknown
 */
export function deriveScheduleStatus({ mode, schedule, tx, nowMs }) {
  if (!schedule || typeof schedule !== 'object') return { state: 'unknown', why: 'no schedule data' };
  if (schedule.deleted === true) return { state: 'cancelled' };
  const expiryMs = timestampToMs(schedule.expiration_time);
  if (!schedule.executed_timestamp) {
    if (expiryMs == null) return { state: 'unknown', why: 'schedule has no expiration time' };
    if (nowMs < expiryMs) {
      return { state: mode === 'owner' ? 'waiting-hold' : 'waiting-pay', expiresInSeconds: (expiryMs - nowMs) / 1000, expiresAtMs: expiryMs };
    }
    // Past expiry but the mirror has not reported the attempt yet.
    return { state: 'awaiting-execution', expiresAtMs: expiryMs };
  }
  // executed_timestamp is only the time of the attempt: the verdict is the scheduled child transaction.
  if (!tx || tx.scheduled !== true) return { state: 'unknown', why: 'execution row not found', executedTimestamp: schedule.executed_timestamp };
  if (tx.result === 'SUCCESS') {
    return { state: 'paid', result: 'SUCCESS', consensusTimestamp: tx.consensus_timestamp, transfers: tx.token_transfers ?? [], transactionId: tx.transaction_id };
  }
  if (tx.result === 'INVALID_SIGNATURE') {
    return { state: 'expired-unsigned', result: tx.result, consensusTimestamp: tx.consensus_timestamp, transactionId: tx.transaction_id };
  }
  return { state: 'failed', result: tx.result, consensusTimestamp: tx.consensus_timestamp, transactionId: tx.transaction_id };
}

/** Pick the scheduled row out of GET /transactions?timestamp=... */
export function pickScheduledRow(txResponse, executedTimestamp) {
  const rows = Array.isArray(txResponse?.transactions) ? txResponse.transactions : [];
  return rows.find((r) => r.scheduled === true && compareTimestamps(r.consensus_timestamp, executedTimestamp) === 0) ?? null;
}

/**
 * What the queue row shows. `row` is the run-record row, `status` comes from deriveScheduleStatus
 * (null when the row has no schedule).
 * @returns {{tone:'green'|'amber'|'red'|'grey', label:string, live?:boolean}}
 */
export function queueChip(row, status) {
  if (row.disposition === 'BLOCK') return { tone: 'red', label: 'Blocked' };
  if (!status) return { tone: 'grey', label: 'Not scheduled' };
  const owner = row.payout?.mode === 'owner';
  switch (status.state) {
    case 'waiting-pay': return { tone: 'green', label: 'Scheduled', live: true };
    case 'waiting-hold': return { tone: 'amber', label: 'HELD — needs owner signature', live: true };
    case 'awaiting-execution': return { tone: 'grey', label: 'Expiry passed — waiting for the network to run it' };
    case 'paid': return { tone: 'green', label: owner ? 'Paid — owner signed' : 'Paid' };
    case 'expired-unsigned': return owner
      ? { tone: 'grey', label: 'Expired — owner did not sign (INVALID_SIGNATURE)' }
      : { tone: 'red', label: 'Failed — INVALID_SIGNATURE' };
    case 'cancelled': return { tone: 'grey', label: 'Cancelled in window' };
    case 'failed': return { tone: 'red', label: `Failed — ${status.result}` };
    default: return { tone: 'grey', label: 'Status not readable' };
  }
}
