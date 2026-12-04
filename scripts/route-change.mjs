// Change a payee's payout route in ENS, signed either by the payee's agent key or by the owner key.
//   node scripts/route-change.mjs <label> agent --new-account --write   → fresh Hedera account (0 transfers), agent writes it
//   node scripts/route-change.mjs <label> owner --keep --write          → owner re-signs the current address (owner-signed, fresh event)
//   node scripts/route-change.mjs <label> owner --to=0x… --write        → owner points the name back to a known account
//   node scripts/route-change.mjs <label> agent|owner --pref=0.0.N --write → payee declares the token it wants (ENSIP-31 payment-preference)
// Testnet only: Sepolia ENSv2 + Hedera testnet. Keys come from the environment, never from files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { AccountCreateTransaction, Client, Hbar, PrivateKey } from '@hiero-ledger/sdk';
import { encodeFunctionData, isAddressEqual, toHex } from 'viem';
import { packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnetAsset, hederaTestnetCoinType } from '../spike/payment-record.mjs';
import { permissioned, rpc, send, ur } from '../spike/ens-v2.mjs';
import { assertSepolia } from '../spike/sepolia.mjs';

const config = JSON.parse(readFileSync(new URL('../config/payees.json', import.meta.url)));
const print = x => console.log(JSON.stringify(x, (_, v) => typeof v === 'bigint' ? String(v) : v));
const mirror = 'https://testnet.mirrornode.hedera.com/api/v1/';

export function routeRequest(label, author, mode) {
  const payee = config.payees.find(p => p.name === `${label}.payrun.eth`);
  assert.ok(payee, `unknown payee ${label}`);
  assert.ok(['agent', 'owner'].includes(author), 'author: agent | owner');
  const to = /^--to=(0x[0-9a-fA-F]{40})$/.exec(mode ?? '')?.[1]?.toLowerCase() ?? null;
  const pref = /^--pref=0\.0\.(\d{1,10})$/.exec(mode ?? '')?.[1] ?? null;
  assert.ok(['--new-account', '--keep'].includes(mode) || to || pref, 'mode: --new-account | --keep | --to=0x… | --pref=0.0.N');
  assert.ok(!to || author === 'owner', 'only the owner points a name to a chosen account');
  return { payee, author, to, fresh: mode === '--new-account', prefToken: pref ? `0x${BigInt(pref).toString(16).padStart(40, '0')}` : null, keyEnv: author === 'owner' ? 'SEPOLIA_OWNER_PRIVATE_KEY' : `SEPOLIA_AGENT_${label.toUpperCase()}_PRIVATE_KEY` };
}

async function freshAccount() {
  const treasuryKey = PrivateKey.fromStringECDSA(process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY.slice(2));
  const client = Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3).setOperator('0.0.11713644', treasuryKey);
  try {
    assert.equal(String(client.ledgerId), 'testnet');
    const key = PrivateKey.generateECDSA(); // throwaway test recipient; its key is not kept
    const tx = await new AccountCreateTransaction().setECDSAKeyWithAlias(key.publicKey).setMaxAutomaticTokenAssociations(-1)
      .setInitialBalance(new Hbar(0)).setMaxTransactionFee(Hbar.fromTinybars(300_000_000)).freezeWith(client).sign(key);
    const response = await tx.execute(client);
    const receipt = await response.getReceipt(client);
    assert.equal(receipt.status.toString(), 'SUCCESS');
    const evm = `0x${key.publicKey.toEvmAddress()}`.toLowerCase();
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${mirror}accounts/${evm}`, { signal: AbortSignal.timeout(9000) });
      if (r.ok && (await r.json()).account === receipt.accountId.toString()) return { accountId: receipt.accountId.toString(), evm, createTx: response.transactionId.toString() };
      await new Promise(res => setTimeout(res, 2000));
    }
    throw new Error('mirror did not show the new account');
  } finally { client.close(); }
}

async function main() {
  const [label, author, mode, flag] = process.argv.slice(2);
  assert.equal(flag, '--write', 'pass --write to send testnet transactions');
  const req = routeRequest(label, author, mode);
  assertSepolia(await rpc.getChainId());
  const signer = privateKeyToAccount(process.env[req.keyEnv]);
  assert.ok(isAddressEqual(signer.address, author === 'owner' ? config.owner : req.payee.agent), 'key does not match the configured signer');
  const name = req.payee.name;
  if (req.prefToken) {
    const value = hederaTestnetAsset(req.prefToken);
    const data = encodeFunctionData({ abi: permissioned.abi, functionName: 'setData', args: [toHex(packetToBytes(name)), 'payment-preference', value] });
    const receipt = await send(signer, `${label}-${author}-setData`, { to: req.payee.resolver, data });
    print({ step: 'preference-changed', name, author, signer: signer.address, preference: value, sepoliaTx: receipt.transactionHash, block: receipt.blockNumber });
    return;
  }
  const current = await rpc.getEnsAddress({ name, coinType: hederaTestnetCoinType, universalResolverAddress: ur.address });
  const target = req.fresh ? await freshAccount() : { evm: req.to ?? current.toLowerCase(), accountId: null };
  if (req.fresh) print({ step: 'hedera-account', ...target });
  const data = encodeFunctionData({ abi: permissioned.abi, functionName: 'setAddress', args: [toHex(packetToBytes(name)), hederaTestnetCoinType, target.evm] });
  const receipt = await send(signer, `${label}-${author}-setAddress`, { to: req.payee.resolver, data });
  const after = await rpc.getEnsAddress({ name, coinType: hederaTestnetCoinType, universalResolverAddress: ur.address });
  assert.ok(after && isAddressEqual(after, target.evm));
  print({ step: 'route-changed', name, author, signer: signer.address, address: target.evm, accountId: target.accountId,
    sepoliaTx: receipt.transactionHash, block: receipt.blockNumber });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error.name, error.cause?.data?.errorName ?? error.status?.toString() ?? error.shortMessage ?? String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
