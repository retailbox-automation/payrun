// Verify every recorded run against the Hedera mirror (no keys): outcomes of scheduled payouts,
// the swap sized from PAY rows only, the HCS audit message for each decision, and the live mandate.
import { readFileSync, readdirSync } from 'node:fs';

const M = 'https://testnet.mirrornode.hedera.com/api/v1/';
const get = async route => { const r = await fetch(M + route, { signal: AbortSignal.timeout(12_000) }); if (!r.ok) throw new Error(`mirror ${r.status} ${route}`); return r.json(); };
const decode = b64 => { try { return JSON.parse(Buffer.from(b64, 'base64').toString('utf8')); } catch { return null; } };

export function expectedOutcome(row, actions) {
  if (row.disposition === 'BLOCK') return 'not-scheduled';
  if (actions.some(a => a.type === 'cancel' && a.scheduleId === row.payout?.scheduleId)) return 'cancelled';
  if (row.disposition === 'PAY') return 'paid';
  return actions.some(a => a.type === 'owner-sign' && a.scheduleId === row.payout?.scheduleId) ? 'paid' : 'expired-unsigned';
}

export async function liveOutcome(row, payee) {
  if (!row.payout) return { outcome: 'not-scheduled' };
  const s = await get(`schedules/${row.payout.scheduleId}`);
  if (s.deleted) return { outcome: 'cancelled' };
  if (!s.executed_timestamp) return { outcome: 'pending' };
  const t = (await get(`transactions?timestamp=${s.executed_timestamp}`)).transactions.find(x => x.scheduled);
  if (!t) return { outcome: 'unknown' };
  if (t.result === 'INVALID_SIGNATURE') return { outcome: 'expired-unsigned' };
  const got = (t.token_transfers ?? []).find(x => x.account === payee?.accountId && x.token_id === '0.0.5449');
  return { outcome: t.result === 'SUCCESS' && got && String(got.amount) === row.required ? 'paid' : `result:${t.result}`, tx: t.transaction_id };
}

export async function verifyHedera(runsDir) {
  const checks = [];
  const add = (claim, ok, detail) => checks.push({ claim, ok: Boolean(ok), detail });
  const allowance = (await get('accounts/0.0.11713633/allowances/tokens?spender.id=0.0.11713644&token.id=0.0.5449')).allowances?.[0];
  add('The spending mandate is a live token allowance owner → treasury agent (HIP-336)', allowance && allowance.amount_granted > 0, allowance ? `${allowance.amount} of ${allowance.amount_granted} left` : 'none');
  const messages = (await get('topics/0.0.11717624/messages?limit=100&order=asc')).messages ?? [];
  const bySeq = new Map(messages.map(m => [m.sequence_number, decode(m.message)]));
  for (const file of readdirSync(runsDir).filter(f => f.endsWith('.json') && f !== 'index.json').sort()) {
    const run = JSON.parse(readFileSync(`${runsDir}/${file}`, 'utf8'));
    const payees = new Map(run.payees.map(p => [p.name, p]));
    for (const row of run.rows) {
      const want = expectedOutcome(row, run.actions ?? []);
      const live = await liveOutcome(row, payees.get(row.name));
      add(`${row.id} ${row.disposition} ${row.name} → ${want}`, live.outcome === want || live.outcome === 'pending', live.outcome);
      const audit = row.audit ? bySeq.get(row.audit.sequence) : null;
      add(`${row.id} decision is in HCS 0.0.11717624 #${row.audit?.sequence}`, audit && audit.id === row.id && audit.disposition === row.disposition, audit?.disposition ?? 'missing');
    }
    const pay = run.rows.filter(r => r.disposition === 'PAY').reduce((n, r) => n + BigInt(r.required), 0n);
    if (run.swap) {
      const t = (await get(`transactions/${run.swap.txId}`)).transactions ?? [];
      const bought = t.flatMap(x => x.token_transfers ?? []).find(x => x.account === '0.0.11713644' && x.token_id === '0.0.5449' && x.amount > 0);
      add(`${run.runId} swap bought exactly the PAY share (${pay}), held and blocked rows not swapped`, bought && BigInt(bought.amount) === pay && BigInt(run.swap.units) === pay, bought?.amount);
    } else add(`${run.runId} no swap because nothing was cleared to pay`, pay === 0n, String(pay));
  }
  return checks;
}
