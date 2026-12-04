// Pay Run CLI: one pay run from an invoice file.
//   node src/payrun.mjs config/invoices.demo.json                          → read-only: ENS + Hedera evidence, model decision, plan
//   node src/payrun.mjs config/invoices.demo.json --execute-hedera-testnet → swap, scheduled payouts, HCS audit, cancel-window watch,
//                                                                            and a public run record in web/data/runs/
// Env: GROQ_API_KEY_PERSONAL (free org), and only for --execute: HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY.
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { observeName } from './ens-evidence.mjs';
import { observeAccount, suggestPayout } from './treasury-model.mjs';
import { prepareRun } from './run-plan.mjs';
import { executePlan } from './execute-plan.mjs';
import { makeHederaActions, readMandate } from './hedera-actions.mjs';
import { watchWindow } from './window-watch.mjs';
import { buildRunRecord } from './run-record.mjs';

const TOKEN_EVM = '0x0000000000000000000000000000000000001549'; // 0.0.5449
const HEDERA = { network: 'testnet', mirror: 'https://testnet.mirrornode.hedera.com/api/v1', token: '0.0.5449', tokenDecimals: 6,
  owner: '0.0.11713633', treasury: '0.0.11713644', topic: '0.0.11717624' };
const root = new URL('../', import.meta.url);
const readJson = rel => JSON.parse(readFileSync(new URL(rel, root)));
const print = x => console.log(JSON.stringify(x, (_, v) => typeof v === 'bigint' ? String(v) : v));
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
// Public testnet RPCs fail transiently (load-balanced backends, rate limits); retry reads, never writes.
export async function retryRead(fn, { tries = 3, delayMs = 2000, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (error) {
      const transient = /RPC|HTTP|timeout|fetch failed|ECONN|socket|Invalid parameters|header not found|устаревший/i.test(String(error?.name) + ' ' + String(error?.message));
      if (!transient || i >= tries) throw error;
      await sleep(delayMs * i);
    }
  }
}

export function loadInvoices(list, config, runId) {
  if (!Array.isArray(list) || !list.length || list.length > 10) throw new RangeError('1–10 invoices per run');
  return list.map((x, i) => {
    if (!config.payees.some(p => p.name === x.payee)) throw new Error(`Unknown payee ${x.payee}`);
    if (!/^\d{1,9}$/.test(String(x.amount))) throw new Error(`Amount must be whole token units: ${x.amount}`);
    return { id: `${runId}-${i + 1}`, name: x.payee, required: BigInt(x.amount), memo: String(x.memo ?? '').slice(0, 80) };
  });
}

async function main() {
  const [file, flag, ...rest] = process.argv.slice(2);
  const writing = flag === '--execute-hedera-testnet';
  if (flag && !writing) throw new Error('Unknown flag');
  const opt = (name, dflt) => Number(rest.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? dflt);
  const windowSeconds = opt('window', 90), holdWindowSeconds = opt('hold-window', 1800);
  const config = readJson('config/payees.json');
  const runId = `run-${nowIso().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${randomUUID().slice(0, 4)}`;
  const startedAt = nowIso();
  const invoices = loadInvoices(JSON.parse(readFileSync(file)), config, runId);
  const fundingCap = await readMandate();
  if (fundingCap <= 0n) throw new Error('Mandate is 0: the owner has not approved a spending allowance for the treasury agent');
  const limits = { fundingCap, approvalThreshold: BigInt(config.approvalThreshold ?? 200000), freshSeconds: config.freshSeconds ?? 900 };
  const payee = name => config.payees.find(p => p.name === name);
  const observed = new Map();
  const ens = name => retryRead(() => observeName({ name, resolver: payee(name).resolver, owner: config.owner, agent: payee(name).agent,
    firstBlock: BigInt(payee(name).firstBlock) }, TOKEN_EVM));
  const plan = await prepareRun(invoices, limits, {
    ens: async invoice => { const o = await ens(invoice.name); observed.set(invoice.name, o); return o; },
    account: address => retryRead(() => observeAccount(address)),
    model: features => suggestPayout(features, process.env.GROQ_API_KEY_PERSONAL),
  });
  print({ step: 'plan', runId, limits, plan });
  if (plan.rows.some(row => row.sourceFailure)) process.exitCode = 1;
  if (!writing) return;
  let adapters, executed = null, actions = [];
  // The record is written as soon as payouts are scheduled (finishedAt null), so the page shows waiting schedules live,
  // and rewritten when the cancel-window watch ends.
  const writeRecord = finished => {
    const record = buildRunRecord({ runId, startedAt, finishedAt: finished ? nowIso() : null, limits, config, observed, plan, executed, actions, hedera: HEDERA });
    writeFileSync(new URL(`web/data/runs/${runId}.json`, root), JSON.stringify(record, null, 2) + '\n');
    const index = readJson('web/data/runs/index.json');
    index.runs = [runId, ...index.runs.filter(r => r !== runId)];
    writeFileSync(new URL('web/data/runs/index.json', root), JSON.stringify(index, null, 2) + '\n');
    print({ step: 'run-record', file: `web/data/runs/${runId}.json`, finished });
  };
  try {
    adapters = await makeHederaActions({ testnetConfirmed: true, treasurySecret: process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY,
      topic: HEDERA.topic, onTx: print, windowSeconds, holdWindowSeconds, revalidate: async row => {
        const latest = await ens(row.name);
        const destination = await retryRead(() => observeAccount(latest.address));
        return latest.tokenMatches && latest.hash === row.evidence.ensHash && destination.accountId === row.evidence.accountId;
      } });
    executed = await executePlan(plan, adapters);
    print({ step: 'executed', rows: executed.map(r => ({ id: r.id, disposition: r.disposition, schedule: r.payout?.scheduleId ?? null, audit: r.audit })) });
    writeRecord(false);
    actions = await watchWindow(executed, { check: row => adapters.revalidate(row), cancel: id => adapters.cancel(id), audit: r => adapters.audit(r) });
    if (actions.length) print({ step: 'window-actions', actions });
  } catch (error) {
    console.error(error.name, error.status?.toString() ?? error.shortMessage ?? String(error.message).split('\n')[0]);
    process.exitCode = 1;
  } finally {
    adapters?.close();
    if (executed) writeRecord(true);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => {
  console.error(error.name, String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
