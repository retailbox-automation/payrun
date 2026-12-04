// Register the treasury agent in the ERC-8004 Identity Registry on Sepolia and link it two ways with ENSIP-25:
// registry entry → services list names treasury.payrun.eth; ENS name → text record agent-registration[<registry>][<agentId>] = "1".
// The agent URI is a data: URI, so the registration file lives on chain, not on our server.
//   node scripts/add-agent-identity.mjs --write-sepolia
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { decodeEventLog, encodeFunctionData, getAddress, isAddressEqual, parseAbi, toHex } from 'viem';
import { packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { permissioned, rpc, send, ur } from '../spike/ens-v2.mjs';
import { assertSepolia } from '../spike/sepolia.mjs';

export const REGISTRY = getAddress('0x8004A818BFB912233c491871b3d84c89A494BD9e'); // erc-8004/erc-8004-contracts README, Ethereum Sepolia
export const registry = { address: REGISTRY, abi: parseAbi([
  'function register(string agentURI) returns (uint256)',
  'function setAgentURI(uint256 agentId, string newURI)',
  'function tokenURI(uint256 tokenId) view returns (string)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]) };
export const NAME = 'treasury.payrun.eth';

// ERC-7930 interoperable address: version 0x0001, chain type eip155 0x0000, chain reference, 20-byte address.
export function erc7930(chainId, address) {
  let ref = BigInt(chainId).toString(16); if (ref.length % 2) ref = '0' + ref;
  return `0x00010000${(ref.length / 2).toString(16).padStart(2, '0')}${ref}14${address.slice(2).toLowerCase()}`;
}
export const ensip25Key = agentId => `agent-registration[${erc7930(11155111, REGISTRY)}][${agentId}]`;

export function registrationFile(agentId) {
  const file = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'Pay Run treasury agent',
    description: 'Pays contractors by their ENS names on Hedera testnet; holds a payout when the payee\'s address was just changed by its agent key; read-only MCP for status and reasons. Testnet only.',
    image: 'https://payrun.retailbox-automation.com/logo-512.png',
    services: [
      { name: 'web', endpoint: 'https://payrun.retailbox-automation.com/' },
      { name: 'MCP', endpoint: 'https://payrun.retailbox-automation.com/mcp', version: '2025-06-18' },
      { name: 'A2A', endpoint: 'https://payrun.retailbox-automation.com/.well-known/agent.json' },
      { name: 'ENS', endpoint: NAME, version: 'v1' },
    ],
    x402Support: false, active: true,
    registrations: agentId == null ? [] : [{ agentId: Number(agentId), agentRegistry: `eip155:11155111:${REGISTRY}` }],
  };
  return `data:application/json;base64,${Buffer.from(JSON.stringify(file)).toString('base64')}`;
}

async function main() {
  assert.equal(process.argv[2], '--write-sepolia', 'pass --write-sepolia to send testnet transactions');
  assertSepolia(await rpc.getChainId());
  const owner = privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
  assert.ok(isAddressEqual(owner.address, '0xa10162aab281754bb7017248cb6209cf69e1fca6'));
  const resolver = await rpc.getEnsResolver({ name: NAME, universalResolverAddress: ur.address });
  const write = (c, fn, args, step) => send(owner, step, { to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: fn, args }) });
  const reg = await write(registry, 'register', [registrationFile(null)], 'erc8004-register');
  const ev = reg.logs.filter(l => isAddressEqual(l.address, REGISTRY)).map(l => { try { return decodeEventLog({ abi: registry.abi, ...l }); } catch { return null; } }).find(e => e?.eventName === 'Registered');
  assert.ok(ev, 'no Registered event'); const agentId = ev.args.agentId;
  await write(registry, 'setAgentURI', [agentId, registrationFile(agentId)], 'erc8004-set-uri');
  const key = ensip25Key(agentId);
  await write({ ...permissioned, address: resolver }, 'setText', [toHex(packetToBytes(NAME)), key, '1'], 'ensip25-text');
  assert.equal(await rpc.getEnsText({ name: NAME, key, universalResolverAddress: ur.address }), '1');
  assert.ok(isAddressEqual(await rpc.readContract({ ...registry, functionName: 'ownerOf', args: [agentId] }), owner.address));
  console.log(JSON.stringify({ step: 'agent-identity-ready', agentId: String(agentId), registry: REGISTRY, ensip25Key: key, name: NAME }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error.name, error.cause?.data?.errorName ?? error.shortMessage ?? String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
