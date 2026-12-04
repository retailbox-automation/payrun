// Ops tooling: move test USDC (0.0.5449) from the treasury test account to the owner test account.
// Held payouts are paid from the owner's own balance once the owner signs; this keeps that balance topped up on testnet.
//   node scripts/fund-owner.mjs <units> --write
import assert from 'node:assert/strict';
import { Client, Hbar, PrivateKey, TransferTransaction } from '@hiero-ledger/sdk';
const [units, flag] = process.argv.slice(2);
assert.equal(flag, '--write', 'pass --write to send a testnet transaction');
assert.match(units ?? '', /^\d{1,7}$/);
const n = Number(units);
assert.ok(n > 0 && n <= 1_000_000, 'at most 1 test USDC per call');
const client = Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3)
  .setOperator('0.0.11713644', PrivateKey.fromStringECDSA(process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY.slice(2)));
try {
  assert.equal(String(client.ledgerId), 'testnet');
  const tx = await new TransferTransaction().addTokenTransfer('0.0.5449', '0.0.11713644', -n).addTokenTransfer('0.0.5449', '0.0.11713633', n)
    .setMaxTransactionFee(Hbar.fromTinybars(200_000_000)).execute(client);
  const receipt = await tx.getReceipt(client);
  console.log(JSON.stringify({ step: 'fund-owner', units: n, status: receipt.status.toString(), txId: tx.transactionId.toString() }));
} finally { client.close(); }
