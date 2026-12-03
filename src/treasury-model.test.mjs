import test from 'node:test';
import assert from 'node:assert/strict';
import * as module from './treasury-model.mjs';

test('из результата модели принимаются только решение и краткая причина',()=>{
  assert.equal(typeof module.parseSuggestion,'function');
  assert.deepEqual(module.parseSuggestion('{"disposition":"HOLD","reason":"Fresh address."}'),{disposition:'HOLD',reason:'Fresh address.'});
  for(const input of ['not JSON','{"disposition":"SEND","reason":"X"}','{"disposition":"PAY","reason":" "}','{"disposition":"PAY","reason":"OK","amount":900}']) assert.equal(module.parseSuggestion(input),null);
});
test('Hedera mirror подсчитывает завершённые входящие переводы, а не число всех tx',()=>{
  const record = {name:'CRYPTOTRANSFER',result:'SUCCESS',transfers:[{account:'0.0.7',amount:2}]};
  assert.equal(module.countIncoming([record,{...record,result:'FAIL'},{...record,name:'SCHEDULECREATE'},{...record,transfers:[{account:'0.0.8',amount:1}]}],'0.0.7'),1);
});
