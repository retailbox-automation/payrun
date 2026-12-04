// Verify the ENS side from Sepolia alone (no keys): each payee's resolver, records, delegated roles,
// and that no agent can write anything else — not another record of its own name, not another payee's name.
import { decodeFunctionResult, encodeFunctionData, isAddressEqual, toHex } from 'viem';
import { namehash, packetToBytes } from 'viem/ens';
import { hederaTestnetAsset, hederaTestnetCoinType } from '../spike/payment-record.mjs';
import { permissioned, read, rpc, ur } from '../spike/ens-v2.mjs';
import { assertSepolia } from '../spike/sepolia.mjs';
import { ensip25Key, registry } from './add-agent-identity.mjs';
import { SEPOLIA, decodeChains, decodeList, listKey, proofKey, readData, verifyProof } from './add-owned-accounts.mjs';

const TOKEN = '0x0000000000000000000000000000000000001549';
const setter = (name, method, value) => {
  const wire = toHex(packetToBytes(name));
  if (method === 'setAddress') return encodeFunctionData({ abi: permissioned.abi, functionName: method, args: [wire, hederaTestnetCoinType, value] });
  if (method === 'setData') return encodeFunctionData({ abi: permissioned.abi, functionName: method, args: [wire, 'payment-preference', value] });
  return encodeFunctionData({ abi: permissioned.abi, functionName: 'setText', args: [wire, 'email', value] });
};

export async function simulateAs(account, resolver, data) {
  try {
    await rpc.call({ account, to: resolver, data });
    return 'allowed';
  } catch (error) {
    const raw = error.cause?.data ?? error.data ?? error.cause?.cause?.data;
    const text = String(error.shortMessage ?? error.message ?? '') + ' ' + String(raw ?? '');
    return /0x4b27a133|EACUnauthorizedAccountRoles/.test(text) ? 'EACUnauthorizedAccountRoles' : `reverted:${text.slice(0, 80)}`;
  }
}

export async function verifyEns(config) {
  assertSepolia(await rpc.getChainId());
  const checks = [];
  const add = (claim, ok, detail) => checks.push({ claim, ok: Boolean(ok), detail });
  const probe = '0x0000000000000000000000000000000000000001';
  for (const p of config.payees) {
    const resolver = await rpc.getEnsResolver({ name: p.name, universalResolverAddress: ur.address });
    add(`${p.name} resolves through its own resolver`, resolver && isAddressEqual(resolver, p.resolver), resolver);
    const address = await rpc.getEnsAddress({ name: p.name, coinType: hederaTestnetCoinType, universalResolverAddress: ur.address });
    add(`${p.name} has a Hedera testnet payout address (coinType 2147483944)`, /^0x[0-9a-f]{40}$/i.test(address ?? ''), address);
    // The resolver answers through the Universal Resolver (a direct data() call reverts on this deployment).
    const [raw, resolvedBy] = await read(ur, 'resolve', [toHex(packetToBytes(p.name)),
      encodeFunctionData({ abi: permissioned.abi, functionName: 'data', args: [namehash(p.name), 'payment-preference'] })]);
    const pref = isAddressEqual(resolvedBy, p.resolver) ? decodeFunctionResult({ abi: permissioned.abi, functionName: 'data', data: raw }) : null;
    add(`${p.name} payment-preference = test USDC 0.0.5449 on eip155:296 (ENSIP-31, ERC-7930)`, pref === hederaTestnetAsset(TOKEN), pref);
    for (const method of ['setAddress', 'setData']) {
      const [, resource, role] = await read({ ...permissioned, address: p.resolver }, 'decodeSetter', [setter(p.name, method, method === 'setData' ? pref : address)]);
      add(`${p.name} agent holds the ${method} role on its own record`, await read({ ...permissioned, address: p.resolver }, 'hasRoles', [resource, role, p.agent]), p.agent);
    }
    add(`${p.name} agent can write its own payout address (simulation)`, (await simulateAs(p.agent, p.resolver, setter(p.name, 'setAddress', probe))) === 'allowed', p.agent);
    add(`${p.name} agent cannot write any other record of its name, e.g. text "email"`, (await simulateAs(p.agent, p.resolver, setter(p.name, 'setText', 'x@example.com'))) === 'EACUnauthorizedAccountRoles', p.agent);
    for (const other of config.payees.filter(o => o.name !== p.name)) {
      add(`${other.name} agent cannot write ${p.name}'s payout address (E12)`, (await simulateAs(other.agent, p.resolver, setter(p.name, 'setAddress', probe))) === 'EACUnauthorizedAccountRoles', other.agent);
    }
  }
  if (config.treasury) {
    const t = config.treasury;
    const context = await rpc.getEnsText({ name: t.name, key: 'agent-context', universalResolverAddress: ur.address });
    add(`${t.name} publishes agent-context (ENSIP-26)`, typeof context === 'string' && context.startsWith('# Pay Run treasury agent'), context?.slice(0, 40));
    const mcp = await rpc.getEnsText({ name: t.name, key: 'agent-endpoint[mcp]', universalResolverAddress: ur.address });
    add(`${t.name} points agent-endpoint[mcp] to the read-only MCP server`, /^https:\/\/[\w.-]+\/mcp$/.test(mcp ?? ''), mcp);
    const wire = toHex(packetToBytes(t.name));
    const own = encodeFunctionData({ abi: permissioned.abi, functionName: 'setText', args: [wire, 'agent-context', 'x'] });
    add(`${t.name} agent may edit its own agent-context`, (await simulateAs(t.agent, t.resolver, own)) === 'allowed', t.agent);
    if (t.erc8004) {
      const id = BigInt(t.erc8004.agentId);
      const mark = await rpc.getEnsText({ name: t.name, key: ensip25Key(id), universalResolverAddress: ur.address });
      add(`${t.name} → ERC-8004 agent #${id}: ENSIP-25 record agent-registration[…][${id}] is set`, typeof mark === 'string' && mark.length > 0, mark);
      const uri = await rpc.readContract({ ...registry, functionName: 'tokenURI', args: [id] });
      const file = JSON.parse(Buffer.from(String(uri).split(',')[1] ?? '', 'base64').toString() || '{}');
      add(`ERC-8004 agent #${id} → its registration file names ${t.name} and points back to the registry`,
        file.services?.some(x => x.name === 'ENS' && x.endpoint === t.name) && file.registrations?.some(r => String(r.agentId) === String(id)), file.name);
    }
    // ENSIP-28: the accounts the treasury operates, each with a consent it signed itself (the owner cannot sign for them).
    const chains = decodeChains(await readData(t.name, 'accounts-chains', t.resolver));
    add(`${t.name} lists owned accounts on chains ${chains.join(', ')} (ENSIP-28)`, chains.length > 0, chains.map(String));
    const now = Math.floor(Date.now() / 1000);
    for (const chainId of chains) {
      for (const account of decodeList(await readData(t.name, listKey(chainId), t.resolver))) {
        const value = await readData(t.name, proofKey(chainId, account), t.resolver);
        const hasCode = chainId === BigInt(SEPOLIA) ? ((await rpc.getCode({ address: account })) ?? '0x').length > 2 : false;
        const r = await verifyProof({ name: t.name, accountChainId: chainId, account, value, now, hasCode });
        const until = r.expiresAt ? new Date(Number(r.expiresAt) * 1000).toISOString().slice(0, 10) : '-';
        add(`${t.name} owned account ${account} on chain ${chainId} signed its own consent (EIP-712, valid to ${until})`, r.ok, r.reason ?? account);
        const copied = await verifyProof({ name: config.payees[0].name, accountChainId: chainId, account, value, now, hasCode });
        add(`  the same consent does not verify for another name (${config.payees[0].name})`, !copied.ok, copied.reason);
        if (chainId === 296n && t.hederaAccount) {
          const evm = (await (await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${t.hederaAccount}`)).json()).evm_address;
          add(`  the chain-296 account is the treasury's Hedera account ${t.hederaAccount}`, Boolean(evm) && isAddressEqual(evm, account), evm);
        }
      }
    }
    add(`${t.name} agent cannot change its own payout address (owner-only)`, (await simulateAs(t.agent, t.resolver, setter(t.name, 'setAddress', probe))) === 'EACUnauthorizedAccountRoles', t.agent);
  }
  return checks;
}
