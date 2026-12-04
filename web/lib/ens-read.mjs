// Live Sepolia reads over plain JSON-RPC (no ENS SDK exists for ENSv2 v1.0.1). `fetchImpl` is injectable for tests.
import { decodeResolvedRecord, decodeUint, decodeAddressUpdatedData, sameHex } from './abi-decode.mjs';

export const HEDERA_TESTNET_COIN_TYPE = 2147483944n;

export function makeRpc(url, fetchImpl = globalThis.fetch) {
  let id = 0;
  return async function rpc(method, params) {
    const res = await fetchImpl(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    if (!res.ok) throw new Error(`Sepolia RPC HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) throw new Error(`Sepolia RPC ${method}: ${body.error.message ?? 'error'}`);
    return body.result;
  };
}

const call = (rpc, to, data) => rpc('eth_call', [{ to, data }, 'latest']);

/** Current ENS records for one payee entry of payees.json, read through the Universal Resolver. */
export async function readPayeeRecords(rpc, payee, universalResolver) {
  const [addrRaw, prefRaw] = await Promise.all([
    call(rpc, universalResolver, payee.calls.addr),
    call(rpc, universalResolver, payee.calls.preference),
  ]);
  const addr = decodeResolvedRecord(addrRaw);
  const pref = decodeResolvedRecord(prefRaw);
  if (!sameHex(addr.resolver, payee.resolver)) throw new Error('Universal Resolver answered from a different resolver than expected');
  const addrBytes = addr.value;
  return {
    resolver: addr.resolver,
    address: addrBytes === '0x' ? null : addrBytes,
    preference: pref.value === '0x' ? null : pref.value,
  };
}

/** Latest AddressUpdated(Hedera testnet) event of this name, who signed it, and when. Null if none found in range. */
export async function readLastAddressChange(rpc, payee, hintTx) {
  const recordId = decodeUint(await call(rpc, payee.resolver, payee.calls.recordId));
  let fromBlock = '0x0';
  if (hintTx) {
    const hint = await rpc('eth_getTransactionByHash', [hintTx]);
    if (hint?.blockNumber) fromBlock = hint.blockNumber;
  }
  const idTopic = '0x' + recordId.toString(16).padStart(64, '0');
  const logs = await rpc('eth_getLogs', [{ address: payee.resolver, fromBlock, toBlock: 'latest', topics: [payee.addressUpdatedTopic, idTopic] }]);
  const mine = logs
    .map((l) => ({ l, d: decodeAddressUpdatedData(l.data) }))
    .filter((x) => x.d.coinType === HEDERA_TESTNET_COIN_TYPE)
    .sort((a, b) => Number(BigInt(a.l.blockNumber) - BigInt(b.l.blockNumber)) || Number(BigInt(a.l.logIndex) - BigInt(b.l.logIndex)));
  const last = mine.at(-1);
  if (!last) return null;
  const [tx, block] = await Promise.all([
    rpc('eth_getTransactionByHash', [last.l.transactionHash]),
    rpc('eth_getBlockByHash', [last.l.blockHash, false]),
  ]);
  if (!tx || !block) throw new Error('Sepolia returned no transaction/block for the AddressUpdated event');
  return {
    txHash: last.l.transactionHash, from: tx.from, to: tx.to,
    blockNumber: Number(BigInt(last.l.blockNumber)), timeMs: Number(BigInt(block.timestamp)) * 1000,
    addressBytes: last.d.addressBytes,
  };
}

/** Who signed: compares the tx sender with the payee's agent/owner key and requires the tx to target the resolver. */
export function classifySigner(change, payee) {
  if (!sameHex(change.to, payee.resolver)) return 'unknown';
  if (sameHex(change.from, payee.agent)) return 'agent';
  if (sameHex(change.from, payee.owner)) return 'owner';
  return 'unknown';
}
