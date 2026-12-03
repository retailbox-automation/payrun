export const hederaTestnetCoinType = 0x80000000n | 296n;
export function hederaTestnetAsset(address) {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('Адрес токена должен содержать 20 байт');
  return '0x0001000002012814' + address.slice(2).toLowerCase();
}
