import test from 'node:test';
import assert from 'node:assert/strict';
import * as executor from './execute-plan.mjs';
const row=(id,disposition,required)=>({id,disposition,required,evidence:{accountId:'0.0.7',ensHash:'0xabc'}});
const plan={rows:[row('a','PAY',15n),row('b','HOLD',11n),row('c','BLOCK',8n),row('d','PAY',3n)],swapUnits:18n,reserved:29n};
function adapters(out,changes={}){return {
  revalidate:async row=>{out.push(['check',row.id]);return true;},
  swap:async n=>{out.push(['swap',n]);return {received:n};},
  schedule:async(row,mode)=>{out.push([mode,row.id]);return {scheduleId:'0.0.8'};},
  audit:async row=>out.push(['audit',row.id]),...changes,
};}
test('свап один и только на сумму PAY; HOLD требует подписи, BLOCK не пишет расписание',async()=>{
  assert.equal(typeof executor.executePlan,'function');
  const out=[];
  const result=await executor.executePlan(plan,adapters(out));
  assert.deepEqual(out,[['check','a'],['check','b'],['check','d'],['swap',18n],['allowance','a'],['audit','a'],['owner','b'],['audit','b'],['audit','c'],['allowance','d'],['audit','d']]);
  assert.equal(result.length,4);
});
test('снимок изменился или сумма не совпала — никаких записей',async()=>{
  const out=[];
  await assert.rejects(executor.executePlan({...plan,swapUnits:29n},adapters(out)),/не совпадает/);
  assert.deepEqual(out,[]);
  await assert.rejects(executor.executePlan(plan,adapters(out,{revalidate:async()=>false})),/устарел/);
  assert.deepEqual(out,[]);
});
test('недостаточный выход свапа не создаёт ни одного расписания',async()=>{
  const out=[];
  await assert.rejects(executor.executePlan(plan,adapters(out,{swap:async()=>({received:17n})})),/недостаточно/);
  assert.ok(out.every(x=>x[0]==='check'));
});
