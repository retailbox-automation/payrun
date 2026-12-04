// Ops tooling: move spare TEST HBAR from our own payee test accounts to the treasury test account (testnet fees are paid in HBAR).
// Each payee keeps 1 HBAR. Run from code/payrun so node resolves @hiero-ledger/sdk.
import { Client, Hbar, PrivateKey, TransferTransaction } from '@hiero-ledger/sdk';

const TREASURY = '0.0.11713644';
const payees = [
  ['0.0.11713646', 'HEDERA_TESTNET_PAYEE_DESIGN_ECDSA_PRIVATE_KEY'],
  ['0.0.11713647', 'HEDERA_TESTNET_PAYEE_DEV_ECDSA_PRIVATE_KEY'],
  ['0.0.11713649', 'HEDERA_TESTNET_PAYEE_OPS_ECDSA_PRIVATE_KEY'],
];
const mirror = 'https://testnet.mirrornode.hedera.com/api/v1/';
for (const [id, env] of payees) {
  const r = await fetch(`${mirror}accounts/${id}`, { signal: AbortSignal.timeout(9000) });
  const balance = BigInt((await r.json()).balance.balance);
  const move = balance - 200_000_000n; // keep 2 HBAR for fees and the transfer itself
  if (move <= 0n) { console.log(JSON.stringify({ id, skip: 'low balance' })); continue; }
  const key = PrivateKey.fromStringECDSA(process.env[env].slice(2));
  const client = Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3).setOperator(id, key);
  try {
    if (String(client.ledgerId) !== 'testnet') throw new Error('not testnet');
    const tx = await new TransferTransaction().addHbarTransfer(id, Hbar.fromTinybars(-move)).addHbarTransfer(TREASURY, Hbar.fromTinybars(move))
      .setMaxTransactionFee(Hbar.fromTinybars(100_000_000)).execute(client);
    const receipt = await tx.getReceipt(client);
    console.log(JSON.stringify({ id, movedTinybar: String(move), status: receipt.status.toString(), tx: tx.transactionId.toString() }));
  } catch (e) { console.error(id, e.name, e.status?.toString() ?? String(e.message).split('\n')[0]); }
  finally { client.close(); }
}
