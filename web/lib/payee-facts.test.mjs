import test from 'node:test';
import assert from 'node:assert/strict';
import { accountFacts, describeAccount } from './payee-facts.mjs';
import { formatDuration } from './format.mjs';
import { fixture } from './fixtures-load.mjs';

const account = fixture('account-payee.json');
const txs = fixture('account-payee-txs.json').transactions;

test('real account of design.payrun.eth: 4 HBAR top-ups, no test-USDC transfer, created 2026-12-03', () => {
  const f = accountFacts({ account, transactions: txs, tokenId: '0.0.5449' });
  assert.equal(f.incomingTokenTransfers, 0);
  assert.equal(f.incomingHbarTransfers, 4);
  assert.equal(f.createdMs, 1796302007580);
  const decisionMs = 1796325412558;
  assert.equal(describeAccount(f, decisionMs, { fmtDuration: formatDuration }), 'account 6 h 30 min old, 0 earlier incoming test USDC transfers');
});
test('beforeTimestamp excludes later transfers', () => {
  const f = accountFacts({ account, transactions: txs, tokenId: '0.0.5449', beforeTimestamp: '1796324300.0' });
  assert.equal(f.incomingHbarTransfers, 3); // 12:46, 18:57:10 and 18:57:34 top-ups; the 19:02:30 one is later
});
test('counts token credits only for the right token, only successes, only positive', () => {
  const id = '0.0.7';
  const mk = (over) => ({ result: 'SUCCESS', consensus_timestamp: '1.1', transfers: [], token_transfers: [], ...over });
  const f = accountFacts({
    account: { account: id, created_timestamp: '1.0' }, tokenId: '0.0.5449', transactions: [
      mk({ token_transfers: [{ token_id: '0.0.5449', account: id, amount: 10 }] }),
      mk({ token_transfers: [{ token_id: '0.0.5449', account: id, amount: -10 }] }),
      mk({ token_transfers: [{ token_id: '0.0.1', account: id, amount: 10 }] }),
      mk({ token_transfers: [{ token_id: '0.0.5449', account: '0.0.8', amount: 10 }] }),
      mk({ result: 'INVALID_SIGNATURE', token_transfers: [{ token_id: '0.0.5449', account: id, amount: 10 }] }),
    ],
  });
  assert.equal(f.incomingTokenTransfers, 1);
  assert.match(describeAccount({ ...f, complete: false }, 10_000, { fmtDuration: formatDuration }), /at least 1 earlier incoming test USDC transfer$/);
});
test('missing created_timestamp is not invented', () => {
  const f = accountFacts({ account: { account: '0.0.1' }, transactions: [], tokenId: 't' });
  assert.match(describeAccount(f, 1, { fmtDuration: formatDuration }), /^account age not recorded/);
});
test('no decision time → "account age not recorded", never a broken phrase', () => {
  assert.equal(describeAccount({ createdMs: 1000, incomingTokenTransfers: 0, complete: true }, null, { fmtDuration: () => 'not recorded' }),
    'account age not recorded, 0 earlier incoming test USDC transfers');
});
