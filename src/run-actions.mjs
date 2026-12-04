// Later human or agent actions (owner signature, cancel) are appended to the run record that owns the schedule.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

export function appendAction(record, action) {
  if (!record?.rows?.some(r => r.payout?.scheduleId === action.scheduleId)) return null;
  const actions = (record.actions ?? []).filter(a => !(a.type === action.type && a.scheduleId === action.scheduleId));
  return { ...record, actions: [...actions, action] };
}
export function recordAction(dir, action) {
  for (const file of readdirSync(dir).filter(f => f.startsWith('run-') && f.endsWith('.json'))) {
    const path = `${dir}/${file}`;
    const next = appendAction(JSON.parse(readFileSync(path, 'utf8')), action);
    if (next) { writeFileSync(path, JSON.stringify(next, null, 2) + '\n'); return file; }
  }
  return null;
}
