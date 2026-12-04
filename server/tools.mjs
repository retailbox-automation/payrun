// The read-only tool registry. One source for tools/list, the agent card and the argument checks.
// Nothing here signs, sends, schedules or cancels: every handler reads run records, Sepolia or the Hedera mirror node.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateArguments } from './schema.mjs';
import { createTtlCache } from './cache.mjs';
import { deriveScheduleStatus, pickScheduledRow } from './schedule-status.mjs';
import { countByDisposition, formatUnits, loadAllRuns, loadRun, RUN_ID_RE } from './runs.mjs';
import { ENS_PARENT, HEDERA, TOKEN_EVM } from './constants.mjs';

// A problem with the caller's input or a missing record: shown to the agent as a tool error, without a stack.
export class ToolInputError extends Error {}

const hashscan = (kind, id) => `https://hashscan.io/testnet/${kind}/${id}`;
const etherscanTx = hash => (/^0x[0-9a-fA-F]{64}$/.test(hash ?? '') ? `https://sepolia.etherscan.io/tx/${hash}` : null);
const SCHEDULE_ID_RE = /^0\.0\.\d{1,10}$/;
const TIMESTAMP_RE = /^\d{1,12}\.\d{1,9}$/;
const TX_ID_RE = /^0\.0\.\d{1,10}-\d{1,12}-\d{1,9}$/;
const isoFromSeconds = seconds => new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function loadPayeeConfig(root) {
  const config = JSON.parse(readFileSync(join(root, 'config', 'payees.json'), 'utf8'));
  if (config?.schema !== 'payrun.payees/1' || !Array.isArray(config.payees)) throw new Error('payees.json has an unexpected shape');
  return config;
}

const noArguments = { type: 'object', properties: {}, additionalProperties: false };

export function createToolRegistry({ root, deps, now = Date.now, cacheTtlMs = 10_000 }) {
  const runsDir = join(root, 'web', 'data', 'runs');
  const config = loadPayeeConfig(root);
  const payees = new Map(config.payees.map(p => [p.name, p]));
  const cache = createTtlCache({ ttlMs: cacheTtlMs, now });
  const nowSeconds = () => Math.floor(now() / 1000);
  const mirror = (path, key = path) => cache.get(`mirror:${key}`, () => deps.mirrorGet(path));

  async function scheduleStatus(payout) {
    const id = payout?.scheduleId;
    if (!SCHEDULE_ID_RE.test(id ?? '')) return { state: 'unavailable', error: 'the run record has no valid schedule id' };
    try {
      const schedule = await mirror(`schedules/${id}`);
      let executedRow = null;
      if (schedule.executed_timestamp != null) {
        if (!TIMESTAMP_RE.test(schedule.executed_timestamp)) throw new Error('mirror returned a malformed executed_timestamp');
        executedRow = pickScheduledRow((await mirror(`transactions?timestamp=${schedule.executed_timestamp}`)).transactions);
      }
      return deriveScheduleStatus({ schedule, executedRow, mode: payout.mode, nowSeconds: nowSeconds() });
    } catch (error) {
      return { state: 'unavailable', scheduleId: id, error: `could not read the Hedera mirror node: ${String(error.message).slice(0, 160)}` };
    }
  }

  const rowView = async row => ({
    ...row,
    live: row.payout ? await scheduleStatus(row.payout)
      : { state: 'not-scheduled', summary: row.disposition === 'BLOCK' ? 'BLOCK: never scheduled, nothing can be paid.' : 'No schedule was created for this row.' },
  });

  const tools = [
    {
      name: 'list_runs',
      title: 'List treasury runs',
      description: 'List the treasury agent\'s payout runs, newest first: run id, start and finish time, how many invoices were decided PAY, HOLD and BLOCK, and the token units bought in the swap. Read from the public run records (no network call); use get_run for live status.',
      inputSchema: noArguments,
      async handler() {
        const runs = await loadAllRuns(runsDir);
        return {
          count: runs.length,
          runs: runs.map(run => ({
            runId: run.runId, startedAt: run.startedAt, finishedAt: run.finishedAt ?? null,
            counts: countByDisposition(run.rows), invoices: (run.rows ?? []).length,
            swapUnits: run.swap?.units ?? null, actions: (run.actions ?? []).length,
          })),
          units: `token ${HEDERA.token} smallest units, ${HEDERA.tokenDecimals} decimals`,
          source: 'run records (web/data/runs)',
        };
      },
    },
    {
      name: 'get_run',
      title: 'Get one run with live schedule status',
      description: 'Return one run record (payees, invoice rows with the decision and reason, swap, later cancel/sign actions) and, for every row that has a Hedera schedule, its LIVE status read now from the Hedera mirror node: cancelled in window, waiting (with seconds left, or waiting for the owner signature), paid, expired because the owner did not sign, or the failure code. Rows decided BLOCK have no schedule.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['runId'],
        properties: { runId: { type: 'string', maxLength: 64, pattern: RUN_ID_RE.source, description: 'A run id from list_runs.' } } },
      async handler({ runId }) {
        const run = await loadRun(runsDir, runId);
        if (!run) throw new ToolInputError(`unknown run "${runId}"; call list_runs for valid ids`);
        return { ...run, rows: await Promise.all((run.rows ?? []).map(rowView)), liveReadAt: isoFromSeconds(nowSeconds()),
          liveSource: `${HEDERA.mirror} (schedules, transactions)` };
      },
    },
    {
      name: 'explain_decision',
      title: 'Explain one payout decision',
      description: 'Explain why one invoice was decided PAY, HOLD or BLOCK: the decision row, the policy reason, whether the model\'s proposal was overridden, the payee\'s ENS evidence as recorded at decision time (who last changed the payout address, how recently, account age, prior transfers) and links to verify it on Sepolia Etherscan, HashScan and the HCS audit topic.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['invoiceId'],
        properties: { invoiceId: { type: 'string', maxLength: 80, pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$', description: 'An invoice/row id from get_run, e.g. "<runId>-1".' } } },
      async handler({ invoiceId }) {
        for (const run of await loadAllRuns(runsDir)) {
          const row = (run.rows ?? []).find(r => r.id === invoiceId);
          if (!row) continue;
          const evidence = (run.payees ?? []).find(p => p.name === row.name) ?? null;
          const payout = row.payout;
          const required = BigInt(row.required);
          return {
            invoiceId, runId: run.runId, runStartedAt: run.startedAt, payee: row.name,
            required: { units: row.required, display: formatUnits(row.required, HEDERA.tokenDecimals), token: run.hedera?.token ?? HEDERA.token },
            decision: row.disposition, modelProposed: row.modelDecision ?? null,
            modelOverridden: row.modelDecision != null && row.modelDecision !== row.disposition,
            reason: row.reason, sourceFailure: row.sourceFailure ?? null,
            limitChecks: run.limits ? {
              approvalThreshold: run.limits.approvalThreshold, aboveApprovalThreshold: required > BigInt(run.limits.approvalThreshold),
              fundingCap: run.limits.fundingCap, aboveFundingCap: required > BigInt(run.limits.fundingCap), freshSeconds: run.limits.freshSeconds,
            } : null,
            payeeEvidenceAtDecision: evidence,
            payout: payout ?? null, audit: row.audit ?? null,
            laterActions: (run.actions ?? []).filter(a => payout && a.scheduleId === payout.scheduleId),
            verification: {
              ensAddressChange: etherscanTx(evidence?.changeTx),
              schedule: payout && SCHEDULE_ID_RE.test(payout.scheduleId) ? hashscan('schedule', payout.scheduleId) : null,
              scheduledTransaction: payout && TX_ID_RE.test(payout.scheduledTxId ?? '') ? hashscan('transaction', payout.scheduledTxId) : null,
              auditTopic: row.audit?.topic ? hashscan('topic', row.audit.topic) : null,
              auditMessage: row.audit?.topic && Number.isInteger(row.audit.sequence)
                ? `${HEDERA.mirror}/topics/${row.audit.topic}/messages/${row.audit.sequence}` : null,
              swap: run.swap?.txId && TX_ID_RE.test(run.swap.txId) ? hashscan('transaction', run.swap.txId) : null,
            },
            source: 'run record as written at decision time; call get_run for the live schedule status',
          };
        }
        throw new ToolInputError(`unknown invoice "${invoiceId}"; call get_run to see the row ids of a run`);
      },
    },
    {
      name: 'get_payee',
      title: 'Read a payee\'s live ENS payout route',
      description: `Read NOW, live, how a contractor is paid: the ENS name's payout address (ENSIP-11, Hedera testnet coin type 2147483944) and ENSIP-31 payment-preference from Sepolia (ENSv2, through the Universal Resolver), whether the preference matches token ${HEDERA.token}, who signed the last address change (agent, owner or unknown) and how many seconds ago, plus the receiving Hedera account's age and prior incoming transfers from the mirror node. Only the registered payee names are accepted.`,
      inputSchema: { type: 'object', additionalProperties: false, required: ['name'],
        properties: { name: { type: 'string', maxLength: 64, enum: [...payees.keys()], description: `A registered payee ENS name under ${ENS_PARENT}.` } } },
      async handler({ name }) {
        const payee = payees.get(name);
        if (!payee) throw new ToolInputError(`unknown payee "${name}"`);
        const ens = await cache.get(`ens:${name}`, () => deps.observeName({ name, resolver: payee.resolver, owner: config.owner, agent: payee.agent,
          firstBlock: BigInt(payee.firstBlock) }, TOKEN_EVM));
        let hedera;
        try {
          const account = await cache.get(`account:${ens.address}`, () => deps.observeAccount(ens.address, nowSeconds()));
          hedera = { accountId: account.accountId, accountAgeSeconds: account.accountAgeSeconds, priorTransfers: account.priorTransfers,
            historySample: account.historySample, hashscan: hashscan('account', account.accountId) };
        } catch (error) {
          hedera = { error: `could not read the Hedera account: ${String(error.message).slice(0, 160)}` };
        }
        return {
          name: ens.name, registry: { resolver: payee.resolver, owner: config.owner, agentKey: payee.agent },
          ens: { address: ens.address, coinType: '2147483944', paymentPreference: ens.preference, tokenMatches: ens.tokenMatches,
            lastAddressChange: { signedBy: ens.changeAuthor, secondsAgo: ens.secondsSinceChange, tx: ens.hash, block: ens.blockNumber, etherscan: etherscanTx(ens.hash) } },
          hedera, expectedToken: HEDERA.token,
          observedAt: isoFromSeconds(ens.observedAt), source: 'live: Sepolia RPC (ENS Universal Resolver, resolver logs) and Hedera mirror node',
        };
      },
    },
    {
      name: 'get_mandate',
      title: 'Read the treasury\'s live spending mandate',
      description: `Read NOW the owner's remaining token allowance to the treasury agent on token ${HEDERA.token}. This is the agent's spending limit and it is enforced by the Hedera network, not by the agent's own code: a PAY transfer above it fails. Returns the amount in smallest units, the decimals (6) and a display value.`,
      inputSchema: noArguments,
      async handler() {
        const units = await cache.get('mandate', () => deps.readMandate());
        return {
          token: HEDERA.token, owner: HEDERA.owner, spender: HEDERA.treasury,
          remaining: { units: String(units), decimals: HEDERA.tokenDecimals, display: formatUnits(units, HEDERA.tokenDecimals) },
          enforcedBy: 'Hedera network (approved token allowance)', readAt: isoFromSeconds(nowSeconds()),
          source: `live: ${HEDERA.mirror}/accounts/${HEDERA.owner}/allowances/tokens`,
        };
      },
    },
  ];

  const annotations = { readOnlyHint: true, openWorldHint: true };
  const byName = new Map(tools.map(t => [t.name, t]));
  return {
    // Same descriptors feed tools/list and the agent card.
    descriptors: () => tools.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema, annotations })),
    names: () => tools.map(t => t.name),
    has: name => byName.has(name),
    async call(name, args) {
      const tool = byName.get(name);
      const problem = validateArguments(tool.inputSchema, args);
      if (problem) throw new ToolInputError(problem);
      return tool.handler(args ?? {});
    },
  };
}
