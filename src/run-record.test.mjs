import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRunRecord,mirrorTxId} from './run-record.mjs';

test('ID транзакций SDK переводятся в формат mirror, наносекунды не теряются',()=>{
  assert.equal(mirrorTxId('0.0.11713644@1796325405.022801469?scheduled'),'0.0.11713644-1796325405-022801469');
  assert.equal(mirrorTxId('0.0.5@17.5'),'0.0.5-17-000000005');
  assert.equal(mirrorTxId(null),null);
  assert.throws(()=>mirrorTxId('abc'));
});
test('запись прогона — только публичные данные, строки с исходами и обмен на долю PAY',()=>{
  const config={parent:'payrun.eth',owner:'0xOwner',payees:[{name:'dev.payrun.eth',resolver:'0xR',agent:'0xA'}]};
  const ev={accountId:'0.0.7',accountAgeSeconds:100,priorTransfers:2,ensHash:'0xh'};
  const plan={rows:[{id:'i1',name:'dev.payrun.eth',required:5n,disposition:'PAY',reason:'ok',modelDecision:'PAY',evidence:ev},
    {id:'i2',name:'dev.payrun.eth',required:9n,disposition:'BLOCK',reason:'over',modelDecision:'PAY',evidence:ev}]};
  const executed=[{id:'i1',payout:{mode:'allowance',scheduleId:'0.0.9',txId:'0.0.1@2.3',scheduledTxId:'0.0.1@2.3?scheduled',expiry:'100.0'},
    trade:{txId:'0.0.1@4.5',received:5n,maxInputTinybar:10n,fundingTx:'0.0.1@6.7'},audit:{topic:'0.0.8',sequence:3}},{id:'i2',payout:null,trade:null,audit:{topic:'0.0.8',sequence:4}}];
  const observed=new Map([['dev.payrun.eth',{address:'0xabc',preference:'0x01',tokenMatches:true,changeAuthor:'owner',hash:'0xh',observedAt:1000,secondsSinceChange:40}]]);
  const rec=buildRunRecord({runId:'r1',startedAt:'s',finishedAt:'f',limits:{fundingCap:300000n,approvalThreshold:200000n,freshSeconds:900},config,observed,plan,executed,hedera:{network:'testnet'}});
  assert.equal(rec.payees.length,1);
  assert.equal(rec.payees[0].changeBlockTime,'1970-01-01T00:16:00Z');
  assert.deepEqual(rec.rows.map(r=>[r.disposition,r.payout?.scheduleId??null,r.audit.sequence]),[['PAY','0.0.9',3],['BLOCK',null,4]]);
  assert.equal(rec.rows[0].payout.scheduledTxId,'0.0.1-2-000000003');
  assert.equal(rec.swap.units,'5');
  assert.equal(rec.limits.fundingCap,'300000');
  assert.ok(!JSON.stringify(rec).match(/PRIVATE|secret|key"/i));
});
