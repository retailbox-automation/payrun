export function hip755Fees(chainId, maxFeePerGas) {
  if (chainId !== 296) throw new Error('Подпись разрешена только на Hedera testnet (296)');
  const gas = 250_000n;
  if (maxFeePerGas <= 0n || gas * maxFeePerGas > 10n ** 18n) throw new Error('Превышен бюджет 1 тестовый HBAR');
  return { gas, maxFeePerGas, maxPriorityFeePerGas: 0n };
}
