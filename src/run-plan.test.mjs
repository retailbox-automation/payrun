import test from 'node:test';
import assert from 'node:assert/strict';
import * as run from './run-plan.mjs';
test('собирает живые признаки, но наружу возвращает только доказательства и план; ошибка источника блокирует строку',async()=>{
  assert.equal(typeof run.prepareRun,'function');
  const inputs=[{id:'i1',name:'design.payrun.eth',required:5n},{id:'i2',name:'dev.payrun.eth',required:5n}];
  const seen=[];
  const output=await run.prepareRun(inputs,{fundingCap:20n,approvalThreshold:10n,freshSeconds:900},{
    ens:async invoice=>{if(invoice.id==='i2')throw new Error('нет источника');return {address:'0x01',changeAuthor:'owner',secondsSinceChange:5,tokenMatches:true,hash:'0xabc'};},
    account:async address=>{seen.push(address);return {accountId:'0.0.7',priorTransfers:4,accountAgeSeconds:1700};},
    model:async features=>{assert.equal(features.accountId,undefined);return {disposition:'PAY',reason:'Known owner and account'};},
  });
  assert.deepEqual(seen,['0x01']);
  assert.equal(output.swapUnits,5n);
  assert.deepEqual(output.rows.map(x=>x.disposition),['PAY','BLOCK']);
  assert.equal(output.rows[0].evidence.ensHash,'0xabc');
  assert.equal(output.rows[1].sourceFailure,'ens');
});
