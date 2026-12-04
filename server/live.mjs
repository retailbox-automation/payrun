// The only module that touches the network: it wires the existing read-only helpers in src/ as tool dependencies.
// observeName: live ENS read on Sepolia. observeAccount: Hedera mirror facts. readMandate: live token allowance.
import { observeName } from '../src/ens-evidence.mjs';
import { observeAccount } from '../src/treasury-model.mjs';
import { readMandate } from '../src/hedera-actions.mjs';
import { HEDERA } from './constants.mjs';

export async function mirrorGet(path) {
  const response = await fetch(`${HEDERA.mirror}/${path}`, { signal: AbortSignal.timeout(8_000), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Hedera mirror HTTP ${response.status}`);
  return response.json();
}

export const liveDeps = { observeName, observeAccount, readMandate, mirrorGet };
