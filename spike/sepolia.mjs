export function assertSepolia(chainId) {
  if (chainId !== 11155111) throw new Error('Разрешены только операции Sepolia (11155111)');
}
