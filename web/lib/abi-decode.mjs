// Minimal hand-written ABI decoding for what the page reads. No keccak, no dependencies.
const strip = (hex) => {
  if (typeof hex !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(hex)) throw new Error('not a hex string');
  return hex.slice(2);
};
const wordAt = (body, byteOffset) => {
  const start = byteOffset * 2;
  if (start < 0 || start + 64 > body.length) throw new Error('ABI data truncated');
  return body.slice(start, start + 64);
};
const toNumber = (word) => {
  const n = BigInt('0x' + word);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ABI offset out of range');
  return Number(n);
};

/** Decode a dynamic `bytes` whose head word (at `headOffset` bytes) holds the offset to length+data. */
function dynamicBytes(body, headOffset) {
  const off = toNumber(wordAt(body, headOffset));
  const len = toNumber(wordAt(body, off));
  const start = (off + 32) * 2;
  if (start + len * 2 > body.length) throw new Error('ABI bytes truncated');
  return '0x' + body.slice(start, start + len * 2);
}

/** Return value of `bytes` (e.g. addr(bytes32,uint256) / data(bytes32,string)): "0x" + data. */
export function decodeBytesResult(hex) {
  return dynamicBytes(strip(hex), 0);
}

/** Return value of UniversalResolver.resolve(bytes,bytes): `(bytes result, address resolver)`.
 *  `result` is itself the ABI-encoded return of the inner call (a `bytes` for addr/data). */
export function decodeResolveResult(hex) {
  const body = strip(hex);
  const result = dynamicBytes(body, 0);
  const resolverWord = wordAt(body, 32);
  if (/[^0]/.test(resolverWord.slice(0, 24))) throw new Error('resolver word is not an address');
  return { result, resolver: '0x' + resolverWord.slice(24) };
}

/** resolve() -> the record bytes the resolver returned (outer tuple + inner bytes). */
export function decodeResolvedRecord(hex) {
  const { result, resolver } = decodeResolveResult(hex);
  return { value: decodeBytesResult(result), resolver };
}

/** Return value of a call returning one uint256 (e.g. getRecordId). Returns BigInt. */
export function decodeUint(hex) {
  return BigInt('0x' + wordAt(strip(hex), 0));
}

/** Data of AddressUpdated(uint256 indexed recordId, uint256 coinType, bytes addressBytes). */
export function decodeAddressUpdatedData(hex) {
  const body = strip(hex);
  return { coinType: BigInt('0x' + wordAt(body, 0)), addressBytes: dynamicBytes(body, 32) };
}

export const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
