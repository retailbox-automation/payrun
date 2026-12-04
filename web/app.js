// Pay Run demo page. No build step, no dependencies. Every status is read live from Sepolia and the Hedera
// mirror node in the browser; run files (data/runs/*.json) are only an index of what to look at.
import { makeRpc, readPayeeRecords, readLastAddressChange, classifySigner } from './lib/ens-read.mjs';
import { makeMirror } from './lib/mirror.mjs';
import { deriveScheduleStatus, queueChip } from './lib/schedule.mjs';
import { decodePaymentPreference, describePaymentPreference } from './lib/payment-preference.mjs';
import { decodeHcsMessage, describeHcs } from './lib/hcs.mjs';
import { accountFacts, describeAccount } from './lib/payee-facts.mjs';
import { timestampToMs, normalizeTxId } from './lib/hedera-time.mjs';
import { formatUnits, formatDuration, formatCountdown, timeAgo, shortHex, formatUtc, NOT_RECORDED } from './lib/format.mjs';

// TODO(lead): the public source repository does not exist yet. Set this to its URL once it does;
// until then the footer link stays a "#repo" placeholder. Do not invent a URL.
const REPO_URL = null;

const TOKEN_LABEL = 'test USDC';
const ETHERSCAN = 'https://sepolia.etherscan.io';
const HASHSCAN = 'https://hashscan.io/testnet';
const FINAL_STATES = new Set(['paid', 'expired-unsigned', 'cancelled', 'failed']);

// ---------- tiny DOM helpers (text only, never innerHTML with data) ----------
const $ = (id) => document.getElementById(id);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const a = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
const code = (text) => h('code', null, text);
const nr = () => h('span', { class: 'nr' }, NOT_RECORDED);
const dash = (v, fn = (x) => x) => (v == null ? nr() : fn(v));
const addrLink = (addr) => a(`${ETHERSCAN}/address/${addr}`, code(shortHex(addr, 8, 6)));
const txLink = (hash, label) => a(`${ETHERSCAN}/tx/${hash}`, label ?? code(shortHex(hash, 10, 6)));
const hs = (kind, id, label) => a(`${HASHSCAN}/${kind}/${id}`, label ?? code(id));

// ---------- state ----------
const S = { cfg: null, index: null, run: null, slots: {}, loaders: {}, gen: 0, mirror: null, rpc: null, lastRead: null, lastExpiryRefresh: 0 };
const slot = (key) => S.slots[key] ?? { status: 'idle' };

async function load(key, fn, { silent = false } = {}) {
  const gen = S.gen;
  S.loaders[key] = () => load(key, fn);
  if (!silent) { S.slots[key] = { status: 'loading' }; render(); }
  try {
    const value = await fn();
    if (gen !== S.gen) return;
    S.slots[key] = { status: 'ok', value };
    S.lastRead = Date.now();
  } catch (error) {
    if (gen !== S.gen) return;
    S.slots[key] = { status: 'error', error };
  }
  render();
}

let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; paint(); });
}

// ---------- loading ----------
async function getJson(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function boot() {
  $('refresh').addEventListener('click', () => { if (S.run) startRun(S.run.runId); });
  $('run-select').addEventListener('change', (e) => { history.replaceState(null, '', `?run=${encodeURIComponent(e.target.value)}`); startRun(e.target.value); });
  $('repo-link').href = REPO_URL ?? '#repo';
  watchNav();
  try {
    [S.cfg, S.index] = await Promise.all([getJson('data/payees.json'), getJson('data/runs/index.json')]);
  } catch (e) {
    $('queue-body').replaceChildren(failBox('couldn’t load the page’s data files', null, e));
    return;
  }
  const runs = S.index.runs ?? [];
  if (!runs.length) { $('queue-body').replaceChildren(h('p', { class: 'muted' }, 'No runs recorded yet.')); return; }
  const wanted = new URLSearchParams(location.search).get('run');
  const newest = runs[0]; // index.json lists runs newest first (the CLI prepends each new run)
  const options = [...runs];
  $('run-select').replaceChildren(...options.map((id) => h('option', { value: id }, id === newest ? `${id} (newest)` : id)));
  const first = runs.includes(wanted) ? wanted : newest;
  $('run-select').value = first;
  startRun(first);
  setInterval(tick, 1000);
  setInterval(pollSchedules, 10_000);
}

async function startRun(runId) {
  S.gen++;
  S.slots = {}; S.loaders = {}; S.run = null;
  paint();
  try { S.run = await getJson(`data/runs/${encodeURIComponent(runId)}.json`); }
  catch (e) { $('queue-body').replaceChildren(failBox(`couldn’t load run ${runId}`, () => startRun(runId), e)); return; }
  const run = S.run;
  S.mirror = makeMirror(run.hedera.mirror);
  S.rpc = makeRpc(run.ens.rpc);
  const note = run.note ? `${run.note} ` : '';
  $('run-note').textContent = run.finishedAt ? `${note}Run ${run.runId}, finished ${run.finishedAt}.`
    : `${note}Run ${run.runId} is in progress: payouts are scheduled and the cancel window is being watched.`;
  paint();

  load('token', () => S.mirror.token(run.hedera.token));
  load('hcs', () => S.mirror.topicMessages(run.hedera.topic, 25));
  for (const row of run.rows) if (row.payout) load(`sched:${row.payout.scheduleId}`, () => fetchSchedule(row.payout.scheduleId));
  if (run.swap?.txId) load('swap', () => S.mirror.transaction(normalizeTxId(run.swap.txId) ?? run.swap.txId));
  for (const p of run.payees) loadPayee(p);
}

async function fetchSchedule(id) {
  const schedule = await S.mirror.schedule(id);
  const exec = schedule.executed_timestamp ? await S.mirror.scheduledExecution(schedule.executed_timestamp) : null;
  return { schedule, exec };
}

function loadPayee(p) {
  const cfgPayee = S.cfg.payees.find((x) => x.name === p.name);
  load(`ens:${p.name}`, async () => {
    if (!cfgPayee) throw new Error(`${p.name} is not listed in data/payees.json, so its ENS records cannot be read live`);
    const records = await readPayeeRecords(S.rpc, cfgPayee, S.cfg.universalResolver);
    const change = await readLastAddressChange(S.rpc, cfgPayee, p.changeTx);
    return { records, change, signer: change ? classifySigner(change, cfgPayee) : null, cfgPayee };
  }).then(() => {
    const ens = slot(`ens:${p.name}`);
    if (ens.status !== 'ok' || !ens.value.records.address) return;
    load(`acct:${p.name}`, async () => {
      const account = await S.mirror.account(ens.value.records.address);
      const txs = await S.mirror.accountTransactions(account.account, 100);
      return { account, transactions: txs.transactions ?? [], complete: !txs.links?.next || txs.transactions.length < 100 };
    });
  });
}

async function pollSchedules() {
  if (!S.run) return;
  S.lastExpiryRefresh = Date.now();
  for (const row of S.run.rows) {
    if (!row.payout) continue;
    const key = `sched:${row.payout.scheduleId}`;
    const s = slot(key);
    const st = s.status === 'ok' ? deriveScheduleStatus({ mode: row.payout.mode, ...s.value, tx: s.value.exec, nowMs: Date.now() }) : null;
    if (st && FINAL_STATES.has(st.state)) continue;
    load(key, () => fetchSchedule(row.payout.scheduleId), { silent: true });
  }
  load('hcs', () => S.mirror.topicMessages(S.run.hedera.topic, 25), { silent: true });
}

// ---------- 1 s tick: countdowns and "ago" strings ----------
function tick() {
  const now = Date.now();
  let expired = false;
  for (const el of document.querySelectorAll('[data-expires-ms]')) {
    const left = (Number(el.dataset.expiresMs) - now) / 1000;
    el.textContent = formatCountdown(left);
    if (left <= 0) expired = true;
  }
  for (const el of document.querySelectorAll('[data-ago-ms]')) el.textContent = timeAgo((now - Number(el.dataset.agoMs)) / 1000);
  if (expired && now - S.lastExpiryRefresh > 4000) pollSchedules();
  if (S.lastRead) $('refreshed').textContent = `Last read ${formatUtc(S.lastRead).slice(11)}`;
}

// ---------- shared view helpers ----------
function failBox(what, retry, err) {
  return h('div', { class: 'fail', role: 'alert' },
    h('span', null, `${what} `),
    retry && h('button', { type: 'button', class: 'btn ghost', onclick: retry }, 'retry'),
    err && h('span', { class: 'detail' }, String(err.message ?? err)));
}
const loadingBox = (what = 'Reading live…') => h('p', { class: 'loading' }, what);
function slotFail(key, what = 'couldn’t read live') {
  const s = slot(key);
  return failBox(what, () => S.loaders[key]?.(), s.error);
}
const decimals = () => S.run?.hedera.tokenDecimals;
const amountText = (units) => h('span', { class: 'amt-text' }, formatUnits(units, decimals()), ' ', h('small', null, TOKEN_LABEL));
const signerTag = (signer) => h('span', { class: `tag ${signer ?? 'unknown'}` }, signer === 'agent' ? 'agent key' : signer === 'owner' ? 'owner key' : 'unknown signer');

function statusFor(row) {
  if (!row.payout) return { slotKey: null, status: null };
  const key = `sched:${row.payout.scheduleId}`;
  const s = slot(key);
  if (s.status !== 'ok') return { slotKey: key, status: null, slot: s };
  return { slotKey: key, slot: s, status: deriveScheduleStatus({ mode: row.payout.mode, schedule: s.value.schedule, tx: s.value.exec, nowMs: Date.now() }) };
}

function countdownSpan(ms) { return h('span', { class: 'count', 'data-expires-ms': ms }, formatCountdown((ms - Date.now()) / 1000)); }

function chipEl(row, st) {
  const c = queueChip(row, st);
  if (row.disposition === 'BLOCK') return h('span', { class: `chip ${c.tone}` }, `Blocked — ${row.reason ?? NOT_RECORDED}`);
  if (st?.state === 'waiting-pay') return h('span', { class: `chip ${c.tone}` }, 'Scheduled — goes in ', countdownSpan(st.expiresAtMs));
  return h('span', { class: `chip ${c.tone}` }, c.label);
}

function signerLine(ens) {
  const c = ens.change;
  if (!c) return null;
  return { c, tag: signerTag(ens.signer) };
}

// ---------- sections ----------
function paint() {
  paintQueue(); paintPayees(); paintEns(); paintSwap(); paintLedger(); paintVerify();
}

function paintQueue() {
  const el = $('queue-body');
  const run = S.run;
  if (!run) return;
  const warn = slot('token').status === 'ok' && Number(slot('token').value.decimals) !== run.hedera.tokenDecimals
    ? failBox('token decimals on Hedera differ from the run record — amounts below may be wrong') : null;
  const rows = run.rows.map((row, i) => {
    const { slotKey, status, slot: s } = statusFor(row);
    let statusCell;
    if (slotKey && !status) statusCell = s.status === 'error' ? slotFail(slotKey) : loadingBox();
    else {
      statusCell = h('div', null, chipEl(row, status));
      if (status?.state === 'waiting-hold') statusCell.append(h('p', { class: 'small' }, 'Unsigned, it expires in ', countdownSpan(status.expiresAtMs), '.'));
      if (status?.state === 'expired-unsigned' && row.payout?.mode === 'owner') statusCell.append(h('p', { class: 'small' }, 'The network rejected it at expiry. The payee received nothing.'));
      if (status?.state === 'paid' && status.transactionId) statusCell.append(h('p', { class: 'small' }, hs('transaction', status.transactionId, 'scheduled transaction')));
    }
    const payeeCell = h('div', null, h('div', { class: 'ens' }, row.name));
    if (row.disposition !== 'BLOCK') payeeCell.append(h('p', { class: 'why' }, h('b', null, 'Agent’s reason: '), row.reason ?? nr()));
    const held = row.disposition === 'HOLD' && heldFacts(row);
    if (held) payeeCell.append(held);
    payeeCell.append(h('p', { class: 'small' }, 'Model proposed: ', row.modelDecision ?? nr(), ' · limits allowed: ', row.disposition));
    return h('tr', null,
      h('td', { class: 'num', 'data-label': '#' }, String(i + 1)),
      h('td', { 'data-label': 'Payee (ENS)' }, payeeCell),
      h('td', { class: 'amt', 'data-label': 'Amount' }, amountText(row.required)),
      h('td', { 'data-label': 'Status' }, statusCell));
  });
  el.replaceChildren(...[warn, h('table', { class: 'qtable' },
    h('thead', null, h('tr', null, h('th'), h('th', null, 'Payee (ENS)'), h('th', null, 'Amount'), h('th', null, 'Status'))),
    h('tbody', null, rows))].filter(Boolean));
}

/** "Why held", from the live ENS change and the live Hedera account, measured at decision time. */
function heldFacts(row) {
  const ens = slot(`ens:${row.name}`), acct = slot(`acct:${row.name}`);
  if (ens.status === 'error') return h('p', { class: 'why amber' }, 'Why it was held: ', slotFail(`ens:${row.name}`));
  if (ens.status !== 'ok' || !ens.value.change) return null;
  const decisionMs = timestampToMs(row.audit?.consensusTimestamp) ?? (S.run.finishedAt ? Date.parse(S.run.finishedAt) : (S.run.startedAt ? Date.parse(S.run.startedAt) : null));
  const { change, signer } = ens.value;
  if (decisionMs == null) return null;
  const parts = [h('b', null, 'Why it was held (facts at decision time, ', formatUtc(decisionMs), '): ')];
  if (change.timeMs <= decisionMs) {
    parts.push(`address had been set ${formatDuration((decisionMs - change.timeMs) / 1000)} earlier by `, h('span', { class: 'nowrap' }, signerTag(signer), ','));
  } else {
    parts.push('the payout address was changed after this decision (see the payee card)');
  }
  if (acct.status === 'ok') {
    const facts = accountFacts({ ...acct.value, tokenId: S.run.hedera.token, beforeTimestamp: row.audit?.consensusTimestamp ?? null });
    parts.push(` ${describeAccount(facts, decisionMs, { tokenLabel: TOKEN_LABEL, fmtDuration: formatDuration })}.`);
  } else if (acct.status === 'error') parts.push('; ', slotFail(`acct:${row.name}`, 'couldn’t read the account live'));
  return h('p', { class: 'why amber' }, parts);
}

function paintPayees() {
  const el = $('payees-body');
  if (!S.run) return;
  el.replaceChildren(...S.run.payees.map(payeeCard));
}

function payeeCard(p) {
  const ens = slot(`ens:${p.name}`), acct = slot(`acct:${p.name}`);
  const card = h('div', { class: 'card' }, h('h3', null, p.name));
  if (ens.status !== 'ok') { card.append(ens.status === 'error' ? slotFail(`ens:${p.name}`) : loadingBox()); return card; }
  const { records, change, signer } = ens.value;
  const pref = decodePaymentPreference(records.preference);
  const dl = h('dl', { class: 'facts' });
  const row = (k, v) => dl.append(h('dt', null, k), h('dd', null, v));
  row('Payout address (from ENS, live)', records.address ? code(records.address) : nr());
  if (acct.status === 'ok') {
    const id = acct.value.account.account;
    row('Hedera account', [hs('account', id), id !== p.accountId ? h('span', { class: 'small' }, ` (run record says ${p.accountId ?? NOT_RECORDED})`) : null]);
  } else row('Hedera account', acct.status === 'error' ? slotFail(`acct:${p.name}`) : loadingBox('Reading the account…'));
  row('Address set', change
    ? [h('span', { 'data-ago-ms': change.timeMs }, timeAgo((Date.now() - change.timeMs) / 1000)), ` (${formatUtc(change.timeMs)}) by `, signerTag(signer), ' ', txLink(change.txHash, 'transaction')]
    : nr());
  if (acct.status === 'ok') {
    const facts = accountFacts({ ...acct.value, tokenId: S.run.hedera.token });
    row('Account', h('span', null,
      facts.createdMs == null ? 'age ' : 'created ', facts.createdMs == null ? nr() : [h('span', { 'data-ago-ms': facts.createdMs }, timeAgo((Date.now() - facts.createdMs) / 1000))],
      `. ${facts.complete ? '' : 'At least '}${facts.incomingTokenTransfers} earlier incoming ${TOKEN_LABEL} ${facts.incomingTokenTransfers === 1 ? 'transfer' : 'transfers'}`,
      ` (${facts.incomingHbarTransfers} HBAR top-up${facts.incomingHbarTransfers === 1 ? '' : 's'}).`));
  }
  const tokenNote = pref.ok && pref.hederaTokenId
    ? (pref.hederaTokenId === S.run.hedera.token ? ' — the token this run pays in' : ` — NOT the run’s token (${S.run.hedera.token})`) : '';
  row('Payment preference', records.preference
    ? [describePaymentPreference(pref, TOKEN_LABEL), tokenNote, h('div', { class: 'small' }, code(records.preference))]
    : nr());
  row('Keys', h('span', null, 'agent ', addrLink(p.agent), ' · owner ', addrLink(p.owner)));
  row('Resolver', addrLink(p.resolver));
  card.append(dl);
  return card;
}

function paintEns() {
  const el = $('ens-body');
  if (!S.run) return;
  el.replaceChildren(...S.run.payees.map((p) => {
    const ens = slot(`ens:${p.name}`);
    const card = h('div', { class: 'card' }, h('h3', null, 'ENS record set'));
    if (ens.status !== 'ok') { card.append(ens.status === 'error' ? slotFail(`ens:${p.name}`) : loadingBox()); return card; }
    const { change, signer } = ens.value;
    if (!change) { card.append(h('p', null, 'No address-change event found for this name.')); return card; }
    card.append(h('dl', { class: 'facts' },
      h('dt', null, 'Name'), h('dd', null, code(p.name)),
      h('dt', null, 'Record'), h('dd', null, 'addr (Hedera testnet, coin type 2147483944)'),
      h('dt', null, 'Value'), h('dd', null, code(change.addressBytes)),
      h('dt', null, 'Signed by'), h('dd', null, signerTag(signer), ' ', addrLink(change.from)),
      h('dt', null, 'When'), h('dd', null, h('span', { 'data-ago-ms': change.timeMs }, timeAgo((Date.now() - change.timeMs) / 1000)), ` (${formatUtc(change.timeMs)}, Sepolia block ${change.blockNumber})`),
      h('dt', null, 'Transaction'), h('dd', null, txLink(change.txHash))),
      h('p', { class: 'small' }, 'Design: a payee’s agent key may edit only the payout address and the payment preference of its own name; it cannot change the owner or any other record.'));
    return card;
  }));
}

function paintSwap() {
  const el = $('swap-body');
  const run = S.run;
  if (!run) return;
  const sum = (mode) => run.rows.filter((r) => r.disposition === mode && r.payout).reduce((t, r) => t + BigInt(r.required), 0n);
  const held = sum('HOLD');
  const kids = [];
  if (!run.swap) {
    kids.push(h('p', { class: 'big' }, 'No swap: nothing was cleared to pay in this run.'));
  } else {
    kids.push(h('div', { class: 'swap' },
      h('span', { class: 'big' }, 'Swap ', formatUnits(run.swap.units, decimals()), ` ${TOKEN_LABEL} (paid share)`)));
    const s = slot('swap');
    if (s.status === 'ok') {
      const t = s.value.transactions?.[0];
      kids.push(h('p', null, 'On Hedera: ', h('span', { class: `chip ${t?.result === 'SUCCESS' ? 'green' : 'red'}` }, t?.result ?? NOT_RECORDED), ' ', t ? hs('transaction', t.transaction_id, 'SaucerSwap transaction') : null));
    } else kids.push(s.status === 'error' ? slotFail('swap') : loadingBox());
  }
  kids.push(h('p', null, held > 0n
    ? ['Held share ', h('b', null, formatUnits(held.toString(), decimals())), ` ${TOKEN_LABEL} not swapped — it stays untouched until the owner signs.`]
    : `Held share: 0.00 ${TOKEN_LABEL} in this run.`));
  el.replaceChildren(...kids);
}

function paintLedger() {
  const run = S.run;
  if (!run) return;
  const rows = run.rows.filter((r) => r.payout).map((r) => {
    const { slotKey, status, slot: s } = statusFor(r);
    const live = !slotKey ? null : status ? [chipEl(r, status)] : (s.status === 'error' ? slotFail(slotKey) : loadingBox());
    const txId = status?.transactionId ?? null;
    return h('tr', null,
      h('td', { 'data-label': 'Schedule' }, hs('schedule', r.payout.scheduleId)),
      h('td', { 'data-label': 'Payee' }, r.name, h('div', { class: 'small' }, `${formatUnits(r.required, decimals())} ${TOKEN_LABEL} · ${r.payout.mode === 'owner' ? 'HOLD (owner signature)' : 'PAY (after cancel window)'}`)),
      h('td', { 'data-label': 'Live status' }, live),
      h('td', { 'data-label': 'Transactions' }, [hs('transaction', normalizeTxId(r.payout.txId) ?? r.payout.txId, 'created'), txId ? [' · ', hs('transaction', txId, 'execution')] : null]));
  });
  $('sched-body').replaceChildren(h('h3', null, 'Scheduled transactions'),
    rows.length ? h('table', { class: 'ltable' }, h('thead', null, h('tr', null, ['Schedule', 'Payee', 'Live status', 'Transactions'].map((t) => h('th', null, t)))), h('tbody', null, rows))
      : h('p', { class: 'muted' }, 'This run scheduled nothing.'));

  const hcs = slot('hcs');
  const box = $('hcs-body');
  const title = h('h3', null, 'Audit log — HCS topic ', hs('topic', run.hedera.topic));
  if (hcs.status !== 'ok') { box.replaceChildren(title, hcs.status === 'error' ? slotFail('hcs') : loadingBox()); return; }
  const msgs = (hcs.value.messages ?? []).map(decodeHcsMessage).sort((x, y) => y.sequence - x.sequence);
  const items = msgs.map((m) => {
    const d = describeHcs(m, { decimals: decimals(), tokenLabel: TOKEN_LABEL, formatUnits });
    const links = d.links.map((l) => l.scheduleId ? hs('schedule', l.scheduleId, `schedule ${l.scheduleId}`)
      : l.sepoliaTx ? txLink(l.sepoliaTx, 'ENS change tx') : l.txId ? hs('transaction', normalizeTxId(l.txId) ?? l.txId, l.label) : null);
    const ms = timestampToMs(m.consensusTimestamp);
    return h('li', null,
      h('time', null, ms == null ? NOT_RECORDED : formatUtc(ms), ` · #${m.sequence ?? '?'}`, m.json?.id === run.runId ? ' · this run' : ''),
      h('strong', null, d.title),
      d.reason ? h('p', { class: 'reason' }, d.reason) : null,
      links.length ? h('p', { class: 'links' }, links) : null);
  });
  box.replaceChildren(title, items.length ? h('ol', { class: 'log' }, items) : h('p', { class: 'muted' }, 'The topic has no messages.'));
}

function paintVerify() {
  const run = S.run;
  if (!run) return;
  const p = run.payees[0];
  const ens = p ? slot(`ens:${p.name}`) : null;
  const liveChange = ens?.status === 'ok' ? ens.value.change : null;
  const changeTx = liveChange?.txHash ?? p?.changeTx ?? null;
  const row0 = run.rows.find((r) => r.payout);
  const st = row0 ? statusFor(row0).status : null;
  const outcome = st ? queueChip(row0, st).label : 'its result code (SUCCESS, or why it failed)';
  const claims = [];
  if (p) claims.push([`${p.name} pays out to the address ENS holds for it`, a(`https://sepolia.app.ens.domains/${p.name}?tab=records`, 'ENS app: records'),
    'The name’s records. The Hedera testnet address is ENSIP-11 coin type 2147483944; the payment preference is a raw data record the app may not render, so use the transaction below as the proof.']);
  if (changeTx) claims.push(['The payout address was last set by the signer shown above', txLink(changeTx, 'Sepolia transaction'),
    'The “From” address is the signer (agent key or owner key) and “To” is the name’s resolver; the logs contain an AddressUpdated event.']);
  if (row0) {
    claims.push(['The payout is a scheduled Hedera transaction with an expiry', hs('schedule', row0.payout.scheduleId, `Schedule ${row0.payout.scheduleId}`),
      'The schedule’s expiration time, whether it waits for expiry, who signed it, and whether it ran.']);
    claims.push([`Its outcome: ${outcome}`, hs('transaction', normalizeTxId(row0.payout.txId) ?? row0.payout.txId, 'Creating transaction'),
      'The scheduled transaction and, once it ran, its result code. A HOLD that nobody signs ends as INVALID_SIGNATURE.']);
  }
  claims.push(['Every decision is written to the audit log', hs('topic', run.hedera.topic, `Topic ${run.hedera.topic}`),
    'Messages in order. Newest first on this page; the same JSON is in the mirror-node API.']);
  claims.push([`${TOKEN_LABEL} is a test token, not money`, hs('token', run.hedera.token, `Token ${run.hedera.token}`),
    'USD Coin (USDC) on Hedera testnet, 6 decimals: the test token of the SaucerSwap testnet pool.']);
  $('verify-body').replaceChildren(h('table', { class: 'vtable' },
    h('thead', null, h('tr', null, ['Claim', 'Where', 'What you will see'].map((t) => h('th', null, t)))),
    h('tbody', null, claims.map(([c, l, w]) => h('tr', null, h('td', { 'data-label': 'Claim' }, c), h('td', { 'data-label': 'Where' }, l), h('td', { 'data-label': 'What you will see' }, w))))));
}

function watchNav() {
  const links = [...document.querySelectorAll('.side nav a')];
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) links.forEach((l) => l.classList.toggle('active', l.getAttribute('href') === `#${e.target.id}`));
  }, { rootMargin: '-20% 0px -70% 0px' });
  document.querySelectorAll('main section[id]').forEach((s) => io.observe(s));
}

boot();
