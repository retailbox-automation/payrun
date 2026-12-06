// Pure helpers for scripts/bloxchain/verify.mjs. No network access here except through the
// clients passed in, so the rejection logic can be tested offline on recorded receipts.
import { decodeFunctionData, isAddressEqual } from 'viem';
import { decodeRevert, extractRevertData } from '@bloxchain/sdk';
import { assertSepolia } from '../../spike/sepolia.mjs';

// Messages public Sepolia RPCs return when the requested block or log range is outside the
// history they keep. Anything else is a real failure and is rethrown.
const PRUNED = /pruned history unavailable|missing trie node|header not found|historical state .*(not available|unavailable)/i;

export function isPrunedError(error) {
  const seen = new Set();
  for (let e = error; e && !seen.has(e); e = e.cause) {
    seen.add(e);
    if (PRUNED.test(`${e.details ?? ''} ${e.shortMessage ?? ''} ${e.message ?? ''}`)) return true;
  }
  return false;
}

// Run the same read on the archive endpoint when the primary one has pruned that history.
export async function withArchive(read, primary, archive) {
  try { return await read(primary); }
  catch (e) {
    if (!archive || !isPrunedError(e)) throw e;
    assertSepolia(await archive.getChainId());
    return read(archive);
  }
}

// Replay a mined transaction as eth_call against the state just before its block and return the
// revert bytes. Returns undefined when the replay does not revert. Throws when the call failed
// without revert bytes (rate limit, timeout, pruned state), so the caller can try another endpoint.
export async function replayRevertData(client, tx) {
  try {
    await client.call({ account: tx.from, to: tx.to, data: tx.input, gas: tx.gas, blockNumber: tx.blockNumber - 1n });
    return undefined;
  } catch (e) {
    const data = extractRevertData(e);
    if (!data) throw e;
    return data;
  }
}

// Try each endpoint in turn; the first one that answers wins. Errors are returned, not hidden.
export async function replayOnAny(clients, tx) {
  const errors = [];
  for (const c of clients) {
    try { return { data: await replayRevertData(c, tx), errors }; }
    catch (e) { errors.push(e.shortMessage ?? String(e.message).split('\n')[0]); }
  }
  return { data: undefined, errors };
}

// Explain why a transaction to the governed account was rejected, from its receipt, the decoded
// call and the replayed revert bytes. ok is true only when every expected part matches.
export function explainRejection({ receipt, tx, revertData, abi, expected }) {
  let call;
  try { call = decodeFunctionData({ abi, data: tx.input }); } catch { call = undefined; }
  const decoded = revertData ? decodeRevert(revertData) : undefined;
  const result = {
    hash: receipt.transactionHash,
    block: receipt.blockNumber,
    status: receipt.status,
    from: tx.from,
    functionName: call?.functionName,
    args: call?.args ?? [],
    error: decoded?.errorName,
    errorArgs: decoded?.args ?? {},
    message: decoded?.message,
  };
  result.ok = receipt.status === 'reverted'
    && isAddressEqual(tx.from, expected.from)
    && isAddressEqual(tx.to, expected.to)
    && result.functionName === expected.functionName
    && JSON.stringify(result.args.map(String)) === JSON.stringify(expected.args.map(String))
    && result.error === expected.error;
  return result;
}
