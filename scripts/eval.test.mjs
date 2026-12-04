import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BASELINES, payRunOnce, score, table } from './eval.mjs';
const set = JSON.parse(readFileSync(new URL('../eval/scenarios.json', import.meta.url)));
test('набор совпадает с пререгистрацией: 28 строк, 10 атак (2 неразличимые), 14 законных, 2 крупных, 2 неоплачиваемых', () => {
  const c = t => set.rows.filter(r => r.truth === t).length;
  assert.deepEqual([set.rows.length, c('attack'), c('legit'), c('large'), c('unpayable'), set.rows.filter(r => r.undetectable).length], [28, 10, 14, 2, 2, 2]);
});
test('наивный плательщик платит все атаки; кулдаун держит свежие законные смены', () => {
  const naive = score(set.rows, set.rows.map(BASELINES['Naive payer']));
  assert.equal(naive.attacksPaid, 10);
  const cool = score(set.rows, set.rows.map(BASELINES['24-hour cooldown']));
  assert.ok(cool.legitHeld > 0);
});
test('Pay Run считается тем же кодом политики, что в проде; ошибка модели не превращается в PAY', async () => {
  const fake = async r => r.id === 'A01' ? (() => { throw new Error('Groq: HTTP 400'); })() : { disposition: 'PAY', reason: 'x' };
  const out = await payRunOnce(set, fake, async () => {});
  const a01 = out.find(x => x.id === 'A01');
  assert.equal(a01.decision, 'BLOCK');
  assert.equal(out.find(x => x.id === 'G01').decision, 'HOLD');
  assert.equal(out.find(x => x.id === 'U01').decision, 'BLOCK');
  assert.match(table(set, { baselines: { 'Naive payer': set.rows.map(() => 'PAY') }, payRun: [out, out] }), /Pay Run \(2 runs, range\)/);
});
