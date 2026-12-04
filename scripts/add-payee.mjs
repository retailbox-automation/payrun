// Onboard one contractor under payrun.eth on Sepolia ENSv2:
// own PermissionedResolver → subname → the contractor's agent may edit only its payout address and payment-preference.
// The owner writes the first records, so the starting route is owner-signed.
// Usage: node scripts/add-payee.mjs <label> <agentKeyEnv> <hederaEvmAddress> --write-sepolia
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { encodeFunctionData, isAddressEqual, toHex, zeroAddress } from 'viem';
import { packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { assertSepolia } from '../spike/sepolia.mjs';
import { hederaTestnetAsset, hederaTestnetCoinType } from '../spike/payment-record.mjs';
import { rpc, factory, ethRegistry, userRegistry, permissioned, ur, read, send } from '../spike/ens-v2.mjs';

const OWNER = '0xa10162aab281754bb7017248cb6209cf69e1fca6';
const SUBREGISTRY = '0x3b79519e8e070c0bd83cfff187702f1ac6080a4f';
const TOKEN = '0x0000000000000000000000000000000000001549'; // 0.0.5449, SaucerSwap testnet USDC
const print = x => console.log(JSON.stringify(x, (_, v) => typeof v === 'bigint' ? String(v) : v));

export function payeePlan(label, hederaAddress) {
  assert.match(label, /^[a-z]{2,12}$/, 'label: 2–12 lowercase letters');
  assert.match(hederaAddress, /^0x[0-9a-fA-F]{40}$/, 'Hedera EVM address');
  const name = `${label}.payrun.eth`;
  const wire = toHex(packetToBytes(name));
  return { name, wire, setters: [
    ['setData', [wire, 'payment-preference', hederaTestnetAsset(TOKEN)]],
    ['setAddress', [wire, hederaTestnetCoinType, hederaAddress.toLowerCase()]],
  ] };
}

async function main() {
  const [label, agentEnv, hederaAddress, flag] = process.argv.slice(2);
  assert.equal(flag, '--write-sepolia', 'pass --write-sepolia to send testnet transactions');
  assertSepolia(await rpc.getChainId());
  const owner = privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
  const agent = privateKeyToAccount(process.env[agentEnv]);
  assert.ok(isAddressEqual(owner.address, OWNER) && !isAddressEqual(agent.address, owner.address));
  const { name, setters } = payeePlan(label, hederaAddress);
  const registry = { ...userRegistry, address: await read(ethRegistry, 'getSubregistry', ['payrun']) };
  assert.ok(isAddressEqual(registry.address, SUBREGISTRY));
  const existing = await rpc.getEnsResolver({ name, universalResolverAddress: ur.address }).catch(() => null);
  assert.ok(!existing || isAddressEqual(existing, zeroAddress), `${name} already has a resolver`);
  const write = (c, fn, args, step, account = owner) => send(account, step, { to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: fn, args }) });
  const salt = BigInt(toHex(randomBytes(16)));
  const resolver = { ...permissioned, address: await read(factory, 'predictProxyAddress', [owner.address, salt]) };
  const root = 1n | (1n << 4n) | (1n << 24n);
  const init = encodeFunctionData({ abi: resolver.abi, functionName: 'initialize', args: [[{ account: owner.address, roleBitmap: root | (root << 128n) }], []] });
  const deployed = await write(factory, 'deployProxy', [permissioned.address, salt, init], `${label}-resolver`);
  const expiry = (await rpc.getBlock()).timestamp + 180n * 86400n;
  await write(registry, 'register', [label, owner.address, zeroAddress, resolver.address, 0n, expiry], `${label}-register`);
  const found = await rpc.getEnsResolver({ name, universalResolverAddress: ur.address });
  assert.ok(found && isAddressEqual(found, resolver.address));
  for (const [method, args] of setters) {
    const payload = encodeFunctionData({ abi: resolver.abi, functionName: method, args });
    await write(resolver, 'grantSetterRoles', [payload, agent.address], `${label}-grant-${method}`);
    const [, resource, role] = await read(resolver, 'decodeSetter', [payload]);
    assert.equal(await read(resolver, 'hasRoles', [resource, role, agent.address]), true);
  }
  for (const [method, args] of setters) await write(resolver, method, args, `${label}-owner-${method}`);
  if ((await rpc.getBalance({ address: agent.address })) < 1_000_000_000_000_000n) {
    await send(owner, `${label}-fund-agent`, { to: agent.address, value: 1_000_000_000_000_000n });
  }
  const address = await rpc.getEnsAddress({ name, coinType: hederaTestnetCoinType, universalResolverAddress: ur.address });
  assert.ok(address && isAddressEqual(address, hederaAddress));
  print({ step: 'payee-ready', name, resolver: resolver.address, owner: owner.address, agent: agent.address,
    hederaAddress: hederaAddress.toLowerCase(), firstBlock: deployed.blockNumber });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error.name, error.cause?.data?.errorName ?? error.shortMessage ?? String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
