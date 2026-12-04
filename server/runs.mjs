// Read-only access to the public run records in web/data/runs. index.json is an allow-list: a run id that is not
// listed there is never turned into a file name.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{2,63}$/;
const MAX_RUNS = 100;

export async function listRunIds(runsDir) {
  const index = JSON.parse(await readFile(join(runsDir, 'index.json'), 'utf8'));
  if (index?.schema !== 'payrun.run-index/1' || !Array.isArray(index.runs)) throw new Error('run index has an unexpected shape');
  return index.runs.filter(id => typeof id === 'string' && RUN_ID_RE.test(id)).slice(0, MAX_RUNS);
}

export async function loadRun(runsDir, runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) return null;
  if (!(await listRunIds(runsDir)).includes(runId)) return null;
  const run = JSON.parse(await readFile(join(runsDir, `${runId}.json`), 'utf8'));
  if (run?.schema !== 'payrun.run/1' || run.runId !== runId) throw new Error(`run record ${runId} has an unexpected shape`);
  return run;
}

// Newest first by start time, whatever order the index lists them in. A record with no startedAt (the old demo
// record) goes last; Array.sort is stable, so such records keep their index order.
export async function loadAllRuns(runsDir) {
  const runs = (await Promise.all((await listRunIds(runsDir)).map(id => loadRun(runsDir, id)))).filter(Boolean);
  const key = run => (typeof run.startedAt === 'string' ? run.startedAt : '');
  return runs.sort((a, b) => key(b).localeCompare(key(a)));
}

export const countByDisposition = rows => {
  const counts = { PAY: 0, HOLD: 0, BLOCK: 0 };
  for (const row of rows ?? []) if (Object.hasOwn(counts, row.disposition)) counts[row.disposition] += 1;
  return counts;
};

// "60000" with 6 decimals -> "0.06"
export function formatUnits(units, decimals = 6) {
  const value = BigInt(units);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals), fraction = digits.slice(digits.length - decimals).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}
