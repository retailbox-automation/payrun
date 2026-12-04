import test from 'node:test';
import assert from 'node:assert/strict';
import * as policy from './payout-policy.mjs';
const stable={id:'stable',required:70n,tokenMatches:true,changeAuthor:'owner',secondsSinceChange:1800,accountAgeSeconds:9000,priorTransfers:8};
const changed={...stable,id:'changed',required:50n,changeAuthor:'agent',secondsSinceChange:10,accountAgeSeconds:20,priorTransfers:0};
const suggest=(disposition='PAY')=>({disposition,reason:'Проверено по истории'});
const limit={fundingCap:150n,approvalThreshold:100n,freshSeconds:900};

test('игнорирует PAY модели при свежей агентской смене нового адреса; удержание не торгуется',()=>{
  assert.equal(typeof policy.planRun,'function');
  const run=policy.planRun([stable,changed],[suggest(),suggest()],limit);
  assert.deepEqual(run.rows.map(x=>x.disposition),['PAY','HOLD']);
  assert.equal(run.swapUnits,70n);
});
test('пропускает свежую запись с ключом владельца и известным получателем',()=>{
  const run=policy.planRun([{...stable,secondsSinceChange:8}],[suggest()],limit);
  assert.equal(run.rows[0].disposition,'PAY');
});
test('лимит расходуется на весь пакет, включая HOLD',()=>{
  const run=policy.planRun([changed,stable,{...stable,id:'third'}],[suggest(),suggest(),suggest()],limit);
  assert.deepEqual(run.rows.map(x=>x.disposition),['HOLD','PAY','BLOCK']);
  assert.equal(run.swapUnits,70n);
});
test('неполные сетевые данные или неизвестный актив нельзя оплатить',()=>{
  for(const patch of [{changeAuthor:'unknown'},{priorTransfers:null},{secondsSinceChange:-1},{required:-5n},{tokenMatches:false}]){
    assert.equal(policy.planRun([{...stable,...patch}],[suggest()],limit).rows[0].disposition,'BLOCK');
  }
});
test('ошибка или невалидный ответ модели не превращается в PAY',()=>{
  for(const decision of [null,{},suggest('APPROVE'),{disposition:'PAY',reason:' '}]){
    assert.equal(policy.planRun([stable],[decision],limit).rows[0].disposition,'BLOCK');
  }
});
test('крупная выплата требует владельца; модель вправе удержать и обычную',()=>{
  assert.equal(policy.planRun([{...stable,required:101n}],[suggest()],limit).rows[0].disposition,'HOLD');
  assert.equal(policy.planRun([stable],[suggest('HOLD')],limit).rows[0].disposition,'HOLD');
});
test('дубликат идентификатора не попадает в пакет',()=>{
  assert.throws(()=>policy.planRun([stable,stable],[suggest(),suggest()],limit),/Повтор/);
});

test('ENSIP-31: получатель просит актив, которого нет в казне, — BLOCK с причиной про актив, до модели и мандата',()=>{
  const row={id:'a',required:5n,tokenMatches:false,changeAuthor:'owner',secondsSinceChange:9999,accountAgeSeconds:9999,priorTransfers:3};
  const out=policy.planRun([row],[{disposition:'PAY',reason:'fine'}],{fundingCap:100n,approvalThreshold:50n,freshSeconds:900});
  assert.equal(out.rows[0].disposition,'BLOCK');
  assert.match(out.rows[0].reason,/ENSIP-31/);
  assert.equal(out.reserved,0n);
  const failed=policy.planRun([{id:'b',required:5n,tokenMatches:false}],[null],{fundingCap:100n,approvalThreshold:50n,freshSeconds:900});
  assert.match(failed.rows[0].reason,/No verified payout route/);
});
