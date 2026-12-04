// Human-readable view of the JSON lines printed by src/payrun.mjs and the scripts. Reads stdin, writes stdout.
//   node src/payrun.mjs config/invoices.demo.json | node scripts/pretty.mjs
import { createInterface } from 'node:readline';

const usdc = units => (Number(units) / 1e6).toFixed(2) + ' test USDC';
const ago = s => s == null ? 'unknown' : s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${(s / 3600).toFixed(1)} h ago`;
const pad = (s, n) => String(s).padEnd(n);
const tag = d => ({ PAY: '\x1b[32mPAY  \x1b[0m', HOLD: '\x1b[33mHOLD \x1b[0m', BLOCK: '\x1b[31mBLOCK\x1b[0m' })[d] ?? pad(d, 5);

export function render(x) {
  switch (x.step) {
    case 'plan': {
      const lines = [`run ${x.runId} · mandate left ${usdc(x.limits.fundingCap)} · owner approval from ${usdc(x.limits.approvalThreshold)}`];
      for (const r of x.plan.rows) {
        const e = r.evidence ?? {};
        lines.push(`  ${pad(r.name, 19)} ${pad(usdc(r.required), 16)} model ${pad(r.modelDecision ?? '-', 5)} → ${tag(r.disposition)}  ${r.reason}`);
        lines.push(`  ${' '.repeat(19)} address set ${ago(e.secondsSinceChange)} by ${e.changeAuthor ?? '?'} key · account ${ago(e.accountAgeSeconds).replace(' ago', ' old')} · ${e.priorTransfers ?? '?'} earlier incoming transfers`);
      }
      lines.push(`  swap only the PAY share: ${usdc(x.plan.swapUnits)}`);
      return lines.join('\n');
    }
    case 'swap': return `SaucerSwap exact-output swap ........ ${x.txId}`;
    case 'fund-allowance-treasury': return `fund the owner account for approved transfers ${x.txId}`;
    case 'schedule-allowance': return `scheduled PAY (runs after the cancel window) ${x.txId}`;
    case 'schedule-owner': return `scheduled HOLD (needs the owner's signature) ${x.txId}`;
    case 'audit': return `decision written to HCS 0.0.11717624 ..... ${x.txId}`;
    case 'cancel': return `\x1b[33mroute changed in the window → schedule deleted\x1b[0m ${x.txId}`;
    case 'executed': return x.rows.map(r => `  ${pad(r.id, 30)} ${tag(r.disposition)} schedule ${r.schedule ?? '—'} · HCS #${r.audit?.sequence ?? '?'}`).join('\n');
    case 'window-actions': return x.actions.map(a => `  cancelled ${a.scheduleId}: ${a.reason}`).join('\n');
    case 'run-record': return `public run record: ${x.file}`;
    case 'route-changed': return `${x.name}: payout address → ${x.address}${x.accountId ? ` (${x.accountId})` : ''}, signed by the ${x.author} key ${x.signer}\n  Sepolia tx ${x.sepoliaTx}`;
    case 'hedera-account': return `new Hedera account ${x.accountId} (${x.evm}), 0 transfers`;
    case 'owner-sign': return `owner approved ${x.scheduleId} with an EVM transaction (HIP-755 signSchedule) ${x.evmTx}`;
    case 'mandate': return `owner allowance to the treasury agent: ${usdc(x.units)}`;
    default: return null;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('scripts/pretty.mjs')) {
  const rl = createInterface({ input: process.stdin });
  rl.on('line', line => {
    let x; try { x = JSON.parse(line); } catch { if (line.trim()) console.log(line); return; }
    const out = render(x); if (out) console.log(out);
  });
}
