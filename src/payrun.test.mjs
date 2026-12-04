import test from 'node:test';
import assert from 'node:assert/strict';
import {loadInvoices,retryRead} from './payrun.mjs';
const config={payees:[{name:'dev.payrun.eth'},{name:'ops.payrun.eth'}]};
test('счета: только известные ENS-имена, целые единицы токена, 1–10 строк, ID от прогона',()=>{
  const out=loadInvoices([{payee:'dev.payrun.eth',amount:'120000',memo:'x'}],config,'run-1');
  assert.deepEqual(out,[{id:'run-1-1',name:'dev.payrun.eth',required:120000n,memo:'x'}]);
  assert.throws(()=>loadInvoices([{payee:'evil.payrun.eth',amount:'1'}],config,'r'),/Unknown payee/);
  assert.throws(()=>loadInvoices([{payee:'dev.payrun.eth',amount:'0.5'}],config,'r'),/whole token units/);
  assert.throws(()=>loadInvoices([],config,'r'),/1–10/);
});

test('чтение повторяется на временной ошибке RPC и не повторяется на логической',async()=>{
  let n=0;
  const ok=await retryRead(async()=>{ if(++n<3) { const e=new Error('Invalid parameters were provided to the RPC method.'); e.name='InvalidParamsRpcError'; throw e; } return 'ok'; },{sleep:async()=>{}});
  assert.equal(ok,'ok'); assert.equal(n,3);
  let m=0;
  await assert.rejects(retryRead(async()=>{ m++; throw new Error('Актуальный адрес ENS расходится с последним событием'); },{sleep:async()=>{}}));
  assert.equal(m,1);
});
