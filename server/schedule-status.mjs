// Live status of one Hedera schedule, derived exactly as docs/RUN-RECORD.md describes.
// Pure functions: the caller reads the mirror node and passes the rows in.

const TOKEN = '0.0.5449';

// "1796414185.321000000" -> 1796414185 (whole seconds), or null for anything else.
export function wholeSeconds(timestamp) {
  const match = /^(\d{1,12})\.\d{1,9}$/.exec(String(timestamp ?? ''));
  return match ? Number(match[1]) : null;
}

// The execution row is the one with scheduled:true; a plain row at the same timestamp is not proof of anything.
export function pickScheduledRow(transactions) {
  const rows = Array.isArray(transactions) ? transactions.filter(t => t && t.scheduled === true) : [];
  return rows.length === 1 ? rows[0] : null;
}

const tokenTransfers = (row, token) => (row.token_transfers ?? [])
  .filter(t => t.token_id === token && typeof t.amount === 'number')
  .map(t => ({ account: t.account, amount: String(t.amount) }));

export function deriveScheduleStatus({ schedule, executedRow, mode, nowSeconds, token = TOKEN }) {
  if (!schedule || typeof schedule.schedule_id !== 'string') throw new TypeError('schedule row is required');
  const base = {
    scheduleId: schedule.schedule_id,
    expiration: schedule.expiration_time ?? null,
    executedTimestamp: schedule.executed_timestamp ?? null,
    signatureCount: Array.isArray(schedule.signatures) ? schedule.signatures.length : 0,
  };
  if (schedule.deleted === true) {
    return { ...base, state: 'cancelled', summary: 'Cancelled inside the window; nothing was sent.' };
  }
  if (schedule.executed_timestamp == null) {
    const expires = wholeSeconds(schedule.expiration_time);
    const left = expires == null ? null : expires - nowSeconds;
    if (left == null) return { ...base, state: 'unknown', summary: 'Mirror node returned no usable expiration time.' };
    if (left > 0) {
      const owner = mode === 'owner';
      return { ...base, state: 'waiting', waitingFor: owner ? 'owner-signature' : 'cancel-window-end', secondsLeft: left,
        summary: owner ? `Held: needs the owner's signature, ${left}s left.` : `Executes at the end of the cancel window, in ${left}s.` };
    }
    return { ...base, state: 'expiry-pending', summary: 'Past its expiration; the mirror node has not recorded the outcome yet.' };
  }
  // executed_timestamp is only the time of the attempt; the outcome is the result code of the scheduled transaction.
  if (!executedRow || executedRow.scheduled !== true) {
    return { ...base, state: 'executed-unconfirmed', summary: 'An execution attempt is recorded but its transaction row was not found.' };
  }
  const resultCode = executedRow.result;
  const common = { ...base, resultCode, executedTransactionId: executedRow.transaction_id ?? null };
  if (resultCode === 'SUCCESS') {
    return { ...common, state: 'paid', transfers: tokenTransfers(executedRow, token), summary: 'Paid: the token transfer succeeded.' };
  }
  if (resultCode === 'INVALID_SIGNATURE') {
    return { ...common, state: 'expired-unsigned', summary: 'Expired: the owner did not sign, so nothing was sent.' };
  }
  return { ...common, state: 'failed', summary: `Execution ended with ${resultCode}.` };
}
