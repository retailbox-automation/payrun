import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from './pretty.mjs';
test('план печатается по-человечески: суммы в test USDC, исход, причина, кто подписал смену', () => {
  const out = render({ step: 'plan', runId: 'r1', limits: { fundingCap: '300000', approvalThreshold: '200000' },
    plan: { swapUnits: '120000', rows: [{ name: 'dev.payrun.eth', required: '120000', modelDecision: 'PAY', disposition: 'PAY', reason: 'Owner change',
      evidence: { secondsSinceChange: 30, changeAuthor: 'owner', accountAgeSeconds: 113000, priorTransfers: 2 } }] } });
  assert.match(out, /0\.12 test USDC/); assert.match(out, /PAY/); assert.match(out, /by owner key/); assert.match(out, /31\.4 h old/);
  assert.equal(render({ step: 'unknown' }), null);
});
