// Owner actions on Hedera testnet (the human in the loop):
//   node scripts/owner.mjs mandate <units> --write    → allowance owner → treasury agent on test USDC 0.0.5449 (the spending limit the network enforces)
//   node scripts/owner.mjs sign <scheduleId> --write  → approve a HELD payout with an ordinary EVM transaction (HIP-755 signSchedule)
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { AccountAllowanceApproveTransaction, Client, Hbar, PrivateKey, ScheduleId } from '@hiero-ledger/sdk';
import { createPublicClient, createWalletClient, http, isAddressEqual } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { hip755Fees } from '../spike/hedera-policy.mjs';
import { recordAction } from '../src/run-actions.mjs';
import { fileURLToPath } from 'node:url';

const OWNER = '0.0.11713633', OWNER_EVM = '0x736fd71bb0ec50222a7dd94f2f3c5b070be17e7f', TREASURY = '0.0.11713644', TOKEN = '0.0.5449';
const SIGN_SCHEDULE = '0x06d15889'; // IHRC755.signSchedule()
const print = x => console.log(JSON.stringify(x, (_, v) => typeof v === 'bigint' ? String(v) : v));

export function scheduleAddress(scheduleId) {
  assert.match(scheduleId, /^0\.0\.\d+$/, 'schedule id 0.0.N');
  return `0x${ScheduleId.fromString(scheduleId).toSolidityAddress()}`;
}
export function mandateUnits(text) {
  assert.match(text ?? '', /^\d{1,7}$/, 'units: integer up to 7 digits');
  const units = BigInt(text);
  assert.ok(units > 0n && units <= 5_000_000n, 'mandate must stay within 5 test USDC');
  return units;
}

async function main() {
  const [command, arg, flag] = process.argv.slice(2);
  assert.equal(flag, '--write', 'pass --write to send a testnet transaction');
  const secret = process.env.HEDERA_TESTNET_OWNER_ECDSA_PRIVATE_KEY;
  const evm = privateKeyToAccount(secret);
  assert.ok(isAddressEqual(evm.address, OWNER_EVM), 'not the test owner key');
  if (command === 'mandate') {
    const units = mandateUnits(arg);
    const client = Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3).setOperator(OWNER, PrivateKey.fromStringECDSA(secret.slice(2)));
    try {
      assert.equal(String(client.ledgerId), 'testnet');
      const response = await new AccountAllowanceApproveTransaction().approveTokenAllowance(TOKEN, OWNER, TREASURY, Number(units))
        .setMaxTransactionFee(Hbar.fromTinybars(300_000_000)).execute(client);
      const receipt = await response.getReceipt(client);
      assert.equal(receipt.status.toString(), 'SUCCESS');
      print({ step: 'mandate', owner: OWNER, spender: TREASURY, token: TOKEN, units, txId: response.transactionId.toString() });
    } finally { client.close(); }
  } else if (command === 'sign') {
    const transport = http('https://testnet.hashio.io/api', { timeout: 15_000, retryCount: 1 });
    const rpc = createPublicClient({ chain: hederaTestnet, transport });
    const wallet = createWalletClient({ account: evm, chain: hederaTestnet, transport });
    const to = scheduleAddress(arg);
    const hash = await wallet.sendTransaction({ to, data: SIGN_SCHEDULE, ...hip755Fees(await rpc.getChainId(), await rpc.getGasPrice()) });
    const receipt = await rpc.waitForTransactionReceipt({ hash, timeout: 65_000 });
    assert.equal(receipt.status, 'success');
    print({ step: 'owner-sign', scheduleId: arg, scheduleAddress: to, evmTx: hash });
    const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    print({ step: 'run-record', file: recordAction(fileURLToPath(new URL('../web/data/runs', import.meta.url)), { type: 'owner-sign', scheduleId: arg, evmTx: hash, at }) });
  } else throw new Error('command: mandate | sign');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error.name, error.status?.toString() ?? error.shortMessage ?? String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
