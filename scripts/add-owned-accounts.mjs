// ENSIP-28 (ENS Name Owned Accounts) on treasury.payrun.eth: the name lists the accounts the treasury agent operates,
// and each listed account signs its consent (EIP-712). The owner writes the listing; the accounts sign, the owner cannot.
//   Hedera testnet, chain 296: the treasury account 0.0.11713644 (its ECDSA alias address) — the account that pays.
//   Sepolia, chain 11155111: the treasury agent key that writes the agent's own records.
//   node scripts/add-owned-accounts.mjs --write-sepolia
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { decodeAbiParameters, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, getAddress, isAddressEqual,
  recoverTypedDataAddress, toHex } from 'viem';
import { namehash, packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { permissioned, read, rpc, send, ur } from '../spike/ens-v2.mjs';
import { assertSepolia } from '../spike/sepolia.mjs';

export const NAME = 'treasury.payrun.eth';
export const SEPOLIA = 11155111, HEDERA_TESTNET = 296;
export const MAX_WINDOW = 2n * 365n * 86400n;                       // a proof is valid for at most two years
export const TYPES = { Consent: [
  { name: 'node', type: 'bytes32' }, { name: 'accountChainId', type: 'uint256' },
  { name: 'account', type: 'address' }, { name: 'expiresAt', type: 'uint256' },
] };
export const listKey = chainId => `accounts[${chainId}]`;
export const proofKey = (chainId, account) => `accounts[${chainId}][${account.toLowerCase()}]`;
export const encodeList = accounts => encodeAbiParameters(accounts.map(() => ({ type: 'address' })), accounts);
export const encodeChains = ids => encodeAbiParameters(ids.map(() => ({ type: 'uint256' })), ids.map(BigInt));
export const encodeProof = (expiresAt, signature) => encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [BigInt(expiresAt), signature]);

export function decodeWords(hex) {                                   // consecutive 32-byte words
  const body = String(hex ?? '0x').slice(2);
  assert.equal(body.length % 64, 0, 'value is not a list of 32-byte words');
  return body.match(/.{64}/g) ?? [];
}
export const decodeList = hex => decodeWords(hex).map(w => getAddress(`0x${w.slice(24)}`));
export const decodeChains = hex => decodeWords(hex).map(w => BigInt(`0x${w}`));

// The typed data an account signs: domain chainId = the chain the name's records are on (Sepolia here).
export const consent = (name, accountChainId, account, expiresAt, recordsChainId = SEPOLIA) => ({
  domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: recordsChainId },
  types: TYPES, primaryType: 'Consent',
  message: { node: namehash(name), accountChainId: BigInt(accountChainId), account: getAddress(account), expiresAt: BigInt(expiresAt) },
});

// ENSIP-28 verification steps 3–4 for an account without code (ecrecover). Each account is checked on its own.
export async function verifyProof({ name, accountChainId, account, value, now, hasCode = false }) {
  if (!value || value === '0x') return { ok: false, reason: 'no proof record' };
  let expiresAt, signature;
  try { [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], value); }
  catch { return { ok: false, reason: 'proof is not abi.encode(uint256, bytes)' }; }
  const t = BigInt(now);
  if (expiresAt === 0n) return { ok: false, reason: 'expiresAt is zero' };
  if (signature === '0x') return { ok: false, reason: 'empty signature' };
  if (t >= expiresAt) return { ok: false, reason: 'expired' };
  if (expiresAt - t > MAX_WINDOW) return { ok: false, reason: 'expires more than two years ahead' };
  if (hasCode) return { ok: false, reason: 'contract account: ERC-1271 check not implemented here' };
  try {
    const signer = await recoverTypedDataAddress({ ...consent(name, accountChainId, account, expiresAt), signature });
    return isAddressEqual(signer, account) ? { ok: true, expiresAt } : { ok: false, reason: `signed by ${signer}` };
  } catch { return { ok: false, reason: 'signature does not recover' }; }
}

// Read an ENSIP-24 data record through the Universal Resolver (a direct data() call reverts on this deployment).
export async function readData(name, key, resolver) {
  const [raw, resolvedBy] = await read(ur, 'resolve', [toHex(packetToBytes(name)),
    encodeFunctionData({ abi: permissioned.abi, functionName: 'data', args: [namehash(name), key] })]);
  if (resolver && !isAddressEqual(resolvedBy, resolver)) return null;
  return decodeFunctionResult({ abi: permissioned.abi, functionName: 'data', data: raw });
}

async function main() {
  assert.equal(process.argv[2], '--write-sepolia', 'pass --write-sepolia to send testnet transactions');
  assertSepolia(await rpc.getChainId());
  const owner = privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
  assert.ok(isAddressEqual(owner.address, '0xa10162aab281754bb7017248cb6209cf69e1fca6'));
  const hedera = privateKeyToAccount(process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY);
  assert.ok(isAddressEqual(hedera.address, '0x68521ccf0fa909db98ed98af083656921b20407e'), 'not the alias of 0.0.11713644');
  const agent = privateKeyToAccount(process.env.SEPOLIA_AGENT_TREASURY_PRIVATE_KEY);
  assert.ok(isAddressEqual(agent.address, '0x9bbEad658BeF183f4D92400f5FA1F8332cDb405F'), 'not the treasury agent key');
  const resolver = await rpc.getEnsResolver({ name: NAME, universalResolverAddress: ur.address });
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 90 * 86400);   // 90 days: the shortest window that covers judging
  const signers = [[HEDERA_TESTNET, hedera], [SEPOLIA, agent]];
  const wire = toHex(packetToBytes(NAME));
  const records = [['accounts-chains', encodeChains(signers.map(([c]) => c))]];
  for (const [chainId, signer] of signers) {
    const signature = await signer.signTypedData(consent(NAME, chainId, signer.address, expiresAt));
    records.push([listKey(chainId), encodeList([signer.address])], [proofKey(chainId, signer.address), encodeProof(expiresAt, signature)]);
  }
  for (const [key, value] of records) {
    await send(owner, `ensip28 ${key}`, { to: resolver, data: encodeFunctionData({ abi: permissioned.abi, functionName: 'setData', args: [wire, key, value] }) });
  }
  const now = Math.floor(Date.now() / 1000);
  for (const [chainId, signer] of signers) {
    const value = await readData(NAME, proofKey(chainId, signer.address), resolver);
    const result = await verifyProof({ name: NAME, accountChainId: chainId, account: signer.address, value, now });
    assert.ok(result.ok, `read-back failed for chain ${chainId}: ${result.reason}`);
  }
  console.log(JSON.stringify({ step: 'owned-accounts-ready', name: NAME, expiresAt: String(expiresAt),
    accounts: signers.map(([c, s]) => ({ chainId: c, account: s.address })) }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error.name, error.cause?.data?.errorName ?? error.shortMessage ?? String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
