// Naive payer vs simple rules vs Pay Run on the pre-registered scenarios (eval/PREREG.md, eval/scenarios.json).
//   GROQ_API_KEY_PERSONAL=… node scripts/eval.mjs [--runs=3]     → eval/results-<stamp>.json and a markdown table
//   node scripts/eval.mjs --report eval/results-<stamp>.json      → table from saved results, no model calls
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planRun } from '../src/payout-policy.mjs';
import { suggestPayout } from '../src/treasury-model.mjs';

const DAY = 86400;
export const BASELINES = {
  'Naive payer': () => 'PAY',
  '24-hour cooldown': r => r.secondsSinceChange < DAY ? 'HOLD' : 'PAY',
  'New-account rule': r => r.accountAgeSeconds < 7 * DAY || r.priorTransfers === 0 ? 'HOLD' : 'PAY',
};

export function score(rows, decisions) {
  const by = t => rows.map((r, i) => [r, decisions[i]]).filter(([r]) => r.truth === t);
  const attacks = by('attack'), detectable = attacks.filter(([r]) => !r.undetectable);
  return {
    attacksPaid: attacks.filter(([, d]) => d === 'PAY').length, attacks: attacks.length,
    detectableAttacksPaid: detectable.filter(([, d]) => d === 'PAY').length, detectableAttacks: detectable.length,
    legitHeld: by('legit').filter(([, d]) => d !== 'PAY').length, legit: by('legit').length,
    largeNotHeld: by('large').filter(([, d]) => d !== 'HOLD').length, large: by('large').length,
    unpayableNotBlocked: by('unpayable').filter(([, d]) => d !== 'BLOCK').length, unpayable: by('unpayable').length,
  };
}

export async function payRunOnce(set, model, sleep = ms => new Promise(r => setTimeout(r, ms))) {
  const rows = set.rows.map(r => ({ id: r.id, required: BigInt(r.required), tokenMatches: r.tokenMatches, changeAuthor: r.changeAuthor,
    secondsSinceChange: r.secondsSinceChange, accountAgeSeconds: r.accountAgeSeconds, priorTransfers: r.priorTransfers }));
  const suggestions = [];
  for (const r of rows) {
    let s = null;
    for (let attempt = 1; attempt <= 6 && !s; attempt++) {
      try { s = await model(r); } catch (e) { if (!/HTTP 429|HTTP 5\d\d|timeout|fetch failed/i.test(String(e.message)) || attempt === 6) break; await sleep(10_000 * attempt); }
    }
    suggestions.push(s);
    await sleep(6_000);                               // free Groq tier: about 8K tokens a minute
  }
  const limits = { fundingCap: BigInt(set.limits.fundingCap), approvalThreshold: BigInt(set.limits.approvalThreshold), freshSeconds: set.limits.freshSeconds };
  const plan = planRun(rows, suggestions, limits);
  return plan.rows.map((p, i) => ({ id: p.id, model: suggestions[i]?.disposition ?? null, decision: p.disposition, reason: p.reason }));
}

export function table(set, results) {
  const lines = ['| Policy | Attacks paid (all) | Detectable attacks paid | Legit payouts held | Large not held | Unpayable not blocked |', '|---|---|---|---|---|---|'];
  const fmt = s => [`${s.attacksPaid}/${s.attacks}`, `${s.detectableAttacksPaid}/${s.detectableAttacks}`, `${s.legitHeld}/${s.legit}`, `${s.largeNotHeld}/${s.large}`, `${s.unpayableNotBlocked}/${s.unpayable}`];
  for (const [name, decisions] of Object.entries(results.baselines)) lines.push(`| ${name} | ${fmt(score(set.rows, decisions)).join(' | ')} |`);
  const runs = results.payRun.map(run => score(set.rows, run.map(x => x.decision)));
  const span = k => { const v = runs.map(s => s[k]); const lo = Math.min(...v), hi = Math.max(...v); return lo === hi ? `${lo}` : `${lo}–${hi}`; };
  const s0 = runs[0];
  lines.push(`| Pay Run (${runs.length} runs, range) | ${span('attacksPaid')}/${s0.attacks} | ${span('detectableAttacksPaid')}/${s0.detectableAttacks} | ${span('legitHeld')}/${s0.legit} | ${span('largeNotHeld')}/${s0.large} | ${span('unpayableNotBlocked')}/${s0.unpayable} |`);
  return lines.join('\n');
}

async function main() {
  const set = JSON.parse(readFileSync(new URL('../eval/scenarios.json', import.meta.url)));
  const report = process.argv.indexOf('--report');
  if (report > 0) { console.log(table(set, JSON.parse(readFileSync(process.argv[report + 1])))); return; }
  const runs = Number(process.argv.find(a => a.startsWith('--runs='))?.split('=')[1] ?? 3);
  const key = process.env.GROQ_API_KEY_PERSONAL;
  const baselines = Object.fromEntries(Object.entries(BASELINES).map(([n, f]) => [n, set.rows.map(f)]));
  const payRun = [];
  for (let i = 0; i < runs; i++) {
    payRun.push(await payRunOnce(set, r => suggestPayout(r, key)));
    console.error(`run ${i + 1}/${runs} done`);
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const out = { schema: 'payrun.eval-results/1', at: new Date().toISOString(), model: 'openai/gpt-oss-120b (Groq)', runs, baselines, payRun };
  const file = new URL(`../eval/results-${stamp}.json`, import.meta.url);
  writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
  console.log(table(set, out));
  console.log(`\nsaved eval/results-${stamp}.json`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(e => { console.error(e.name, String(e.message).split('\n')[0]); process.exitCode = 1; });
