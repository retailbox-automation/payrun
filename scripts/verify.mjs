// "Don't trust the page": re-read every claim from Sepolia and the Hedera mirror. No keys needed.
//   node scripts/verify.mjs [--json]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verifyEns } from './verify-ens.mjs';
import { verifyHedera } from './verify-hedera.mjs';

const config = JSON.parse(readFileSync(new URL('../config/payees.json', import.meta.url)));
const sections = [['ENS (Sepolia)', () => verifyEns(config)],
  ['Hedera testnet (mirror node)', () => verifyHedera(fileURLToPath(new URL('../web/data/runs', import.meta.url)))]];
let failed = 0;
const all = [];
for (const [title, run] of sections) {
  const checks = await run();
  all.push({ section: title, checks });
  if (!process.argv.includes('--json')) {
    console.log(`\n${title}`);
    for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.claim}`);
  }
  failed += checks.filter(c => !c.ok).length;
}
if (process.argv.includes('--json')) console.log(JSON.stringify(all, null, 2));
console.log(`\n${all.reduce((n, s) => n + s.checks.length, 0)} checks, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
