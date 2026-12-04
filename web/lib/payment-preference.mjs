// ENSIP-31 `payment-preference` value: an ERC-7930 interoperable address.
// Layout: version(2) | chainType(2) | chainRefLen(1) | chainRef | addrLen(1) | address.
// eip155 = chainType 0x0000. Hedera testnet = chain id 296 (0x0128).
const HEDERA_TESTNET_CHAIN_ID = 296n;

export function decodePaymentPreference(hex) {
  if (typeof hex !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(hex)) return { ok: false, reason: 'not recorded' };
  const b = hex.slice(2).toLowerCase();
  const byte = (i) => parseInt(b.slice(i * 2, i * 2 + 2), 16);
  if (b.length < 12) return { ok: false, reason: 'too short' };
  const version = parseInt(b.slice(0, 4), 16);
  if (version !== 1) return { ok: false, reason: `unknown ERC-7930 version ${version}` };
  const chainType = b.slice(4, 8);
  if (chainType !== '0000') return { ok: false, reason: `unsupported chain type 0x${chainType}` };
  const refLen = byte(4);
  const refEnd = 5 + refLen;
  if (b.length < (refEnd + 1) * 2) return { ok: false, reason: 'truncated chain reference' };
  const chainId = refLen ? BigInt('0x' + b.slice(10, refEnd * 2)) : 0n;
  const addrLen = byte(refEnd);
  if (b.length !== (refEnd + 1 + addrLen) * 2) return { ok: false, reason: 'address length mismatch' };
  const address = '0x' + b.slice((refEnd + 1) * 2);
  const out = { ok: true, chainId, address, hederaTestnet: chainId === HEDERA_TESTNET_CHAIN_ID };
  // Hedera token ids are mirrored as "long-zero" EVM addresses: 12 zero bytes + 8-byte entity number.
  if (out.hederaTestnet && addrLen === 20 && /^0x0{24}[0-9a-f]{16}$/.test(address)) {
    out.hederaTokenId = `0.0.${BigInt('0x' + address.slice(26)).toString()}`;
  }
  return out;
}

/** Plain-English sentence; `tokenLabel` e.g. "test USDC". */
export function describePaymentPreference(decoded, tokenLabel) {
  if (!decoded?.ok) return `payment preference ${decoded?.reason ?? 'not recorded'}`;
  if (decoded.hederaTestnet && decoded.hederaTokenId) {
    return `pays in ${tokenLabel ? tokenLabel + ' ' : ''}${decoded.hederaTokenId} on Hedera testnet`;
  }
  return `pays in token ${decoded.address} on eip155:${decoded.chainId}`;
}
