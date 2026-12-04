// HCS audit-log messages: the mirror node returns base64; the agent writes JSON.
export function decodeHcsMessage(msg) {
  const out = { sequence: msg.sequence_number ?? null, consensusTimestamp: msg.consensus_timestamp ?? null, raw: null, json: null };
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(msg.message)); }
  catch { return { ...out, error: 'message is not valid UTF-8' }; }
  out.raw = text;
  try { out.json = JSON.parse(text); } catch { /* plain text message */ }
  return out;
}

function base64ToBytes(b64) {
  if (typeof b64 !== 'string') throw new Error('no message');
  if (typeof Buffer !== 'undefined') return Uint8Array.from(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** One plain-English line per message, plus the facts a reader can verify. */
export function describeHcs(decoded, { decimals = 6, tokenLabel = 'test USDC', formatUnits } = {}) {
  const j = decoded.json;
  const amount = (u) => (formatUnits ? formatUnits(u, decimals) : u);
  if (!j || typeof j !== 'object') return { kind: 'text', title: decoded.raw ?? 'unreadable message', links: [] };
  if (j.type === 'payrun-testnet-swap') {
    return { kind: 'swap', title: `Swap on SaucerSwap testnet: received ${amount(j.received)} ${tokenLabel}`, links: [{ label: 'swap tx', txId: j.tx }] };
  }
  if (typeof j.disposition === 'string') {
    const verb = { PAY: 'Decided PAY', HOLD: 'Decided HOLD', BLOCK: 'Decided BLOCK' }[j.disposition] ?? `Decided ${j.disposition}`;
    return {
      kind: 'decision', disposition: j.disposition,
      title: `${verb}: ${amount(j.units)} ${tokenLabel}`,
      reason: j.reason ?? null,
      links: [
        ...(j.scheduleId ? [{ label: 'schedule', scheduleId: j.scheduleId }] : []),
        ...(j.ensHash ? [{ label: 'ENS change', sepoliaTx: j.ensHash }] : []),
      ],
      swapTx: j.swapTx ?? null,
    };
  }
  return { kind: 'json', title: decoded.raw.length > 160 ? decoded.raw.slice(0, 157) + '…' : decoded.raw, links: [] };
}
