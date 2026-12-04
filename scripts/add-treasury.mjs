// treasury.payrun.eth: the treasury agent's own ENS identity (ENSIP-26).
// The owner creates the name with its own resolver and lets the treasury agent key edit only its agent records;
// the agent then publishes what it does and where its read-only MCP endpoint is.
//   node scripts/add-treasury.mjs --write-sepolia
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { encodeFunctionData, isAddressEqual, toHex, zeroAddress } from 'viem';
import { packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnetCoinType } from '../spike/payment-record.mjs';
import { ethRegistry, factory, permissioned, read, rpc, send, ur, userRegistry } from '../spike/ens-v2.mjs';
import { assertSepolia } from '../spike/sepolia.mjs';

export const NAME = 'treasury.payrun.eth';
export const HEDERA_TREASURY_EVM = '0x68521ccf0fa909db98ed98af083656921b20407e'; // 0.0.11713644
export const ENDPOINTS = { 'agent-endpoint[mcp]': 'https://payrun.retailbox-automation.com/mcp', 'agent-endpoint[web]': 'https://payrun.retailbox-automation.com/' };
export const CONTEXT = `# Pay Run treasury agent
I pay contractors by their ENS names under payrun.eth. For each invoice I read the payee's payout address (coinType 2147483944, Hedera testnet) and its ENSIP-31 payment-preference, check which key signed the last address change and the receiving account's history, then decide PAY, HOLD or BLOCK.
PAY is a Hedera scheduled transfer that runs after a cancel window; HOLD waits for the owner's signature; BLOCK is never scheduled. My spending limit is the owner's token allowance, enforced by Hedera. Every decision goes to HCS topic 0.0.11717624.
Ask me over MCP (read-only): agent-endpoint[mcp]. Testnet only.`;

export function treasuryRecords() {
  const wire = toHex(packetToBytes(NAME));
  return [['agent-context', CONTEXT], ...Object.entries(ENDPOINTS)].map(([key, value]) => [wire, key, value]);
}

async function main() {
  assert.equal(process.argv[2], '--write-sepolia', 'pass --write-sepolia to send testnet transactions');
  assertSepolia(await rpc.getChainId());
  const owner = privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
  const agent = privateKeyToAccount(process.env.SEPOLIA_AGENT_TREASURY_PRIVATE_KEY);
  assert.ok(isAddressEqual(owner.address, '0xa10162aab281754bb7017248cb6209cf69e1fca6') && !isAddressEqual(owner.address, agent.address));
  const write = (c, fn, args, step, account = owner) => send(account, step, { to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: fn, args }) });
  const registry = { ...userRegistry, address: await read(ethRegistry, 'getSubregistry', ['payrun']) };
  const existing = await rpc.getEnsResolver({ name: NAME, universalResolverAddress: ur.address }).catch(() => null);
  assert.ok(!existing || isAddressEqual(existing, zeroAddress), `${NAME} already has a resolver`);
  const salt = BigInt(toHex(randomBytes(16)));
  const resolver = { ...permissioned, address: await read(factory, 'predictProxyAddress', [owner.address, salt]) };
  const root = 1n | (1n << 4n) | (1n << 24n);
  const init = encodeFunctionData({ abi: resolver.abi, functionName: 'initialize', args: [[{ account: owner.address, roleBitmap: root | (root << 128n) }], []] });
  const deployed = await write(factory, 'deployProxy', [permissioned.address, salt, init], 'treasury-resolver');
  const expiry = (await rpc.getBlock()).timestamp + 180n * 86400n;
  await write(registry, 'register', ['treasury', owner.address, zeroAddress, resolver.address, 0n, expiry], 'treasury-register');
  await write(resolver, 'setAddress', [toHex(packetToBytes(NAME)), hederaTestnetCoinType, HEDERA_TREASURY_EVM], 'treasury-owner-setAddress');
  const records = treasuryRecords();
  for (const args of records) await write(resolver, 'grantSetterRoles', [encodeFunctionData({ abi: resolver.abi, functionName: 'setText', args }), agent.address], `treasury-grant-${args[1]}`);
  if ((await rpc.getBalance({ address: agent.address })) < 1_000_000_000_000_000n) await send(owner, 'treasury-fund-agent', { to: agent.address, value: 1_000_000_000_000_000n });
  for (const args of records) await write(resolver, 'setText', args, `treasury-agent-${args[1]}`, agent);
  for (const [, key, value] of records) assert.equal(await rpc.getEnsText({ name: NAME, key, universalResolverAddress: ur.address }), value);
  console.log(JSON.stringify({ step: 'treasury-ready', name: NAME, resolver: resolver.address, agent: agent.address, firstBlock: String(deployed.blockNumber), keys: records.map(r => r[1]) }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error.name, error.cause?.data?.errorName ?? error.shortMessage ?? String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
