import { compareTimestamps, timestampToMs } from './hedera-time.mjs';

/**
 * Facts about a payee's Hedera account from the mirror node, as of `beforeTimestamp` (Hedera ts) or now.
 * incomingTokenTransfers counts successful transactions that credited the account with `tokenId`;
 * incomingHbarTransfers counts successful ones that credited it with HBAR (top-ups, fees excluded).
 * `complete` is false when the transaction list was cut off (mirror paging), so the counts are lower bounds.
 */
export function accountFacts({ account, transactions, tokenId, beforeTimestamp = null, complete = true }) {
  const createdMs = timestampToMs(account?.created_timestamp);
  let incomingTokenTransfers = 0, incomingHbarTransfers = 0;
  const id = account?.account;
  for (const t of transactions ?? []) {
    if (t.result !== 'SUCCESS') continue;
    if (beforeTimestamp && compareTimestamps(t.consensus_timestamp, beforeTimestamp) !== -1) continue;
    if ((t.token_transfers ?? []).some((x) => x.account === id && x.token_id === tokenId && Number(x.amount) > 0)) incomingTokenTransfers++;
    if ((t.transfers ?? []).some((x) => x.account === id && Number(x.amount) > 0)) incomingHbarTransfers++;
  }
  return { createdMs, incomingTokenTransfers, incomingHbarTransfers, complete };
}

/** One line for a payee card / HELD explanation. `refMs` = the moment the age is measured at. */
export function describeAccount(facts, refMs, { tokenLabel = 'test USDC', fmtDuration }) {
  const age = facts.createdMs == null || refMs == null || !Number.isFinite(refMs - facts.createdMs) ? 'account age not recorded' : `account ${fmtDuration((refMs - facts.createdMs) / 1000)} old`;
  const n = facts.incomingTokenTransfers;
  const lower = facts.complete ? '' : 'at least ';
  return `${age}, ${lower}${n} earlier incoming ${tokenLabel} ${n === 1 ? 'transfer' : 'transfers'}`;
}
