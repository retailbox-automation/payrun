import test from 'node:test';
import assert from 'node:assert/strict';
import {watchWindow} from './window-watch.mjs';

const row=(id,disposition,expirySec)=>({id,disposition,required:5n,payout:disposition==='BLOCK'?null:{scheduleId:`0.0.${id}`,expiry:`${expirySec}.000000000`}});
test('маршрут сменился в окне — PAY удаляется и это пишется в журнал; HOLD и BLOCK не трогаются',async()=>{
  let t=1_000_000, calls=[];
  const res=await watchWindow([row(1,'PAY',1100),row(2,'HOLD',1100),row(3,'BLOCK',0),row(4,'PAY',1100)],{
    now:()=>t, sleep:async ms=>{t+=ms;},
    check:async r=>{calls.push(['check',r.id]);return !(r.id===4 && t>=1_020_000);},
    cancel:async id=>{calls.push(['cancel',id]);return {txId:'tx-'+id};},
    audit:async r=>{calls.push(['audit',r.id,r.disposition,r.event]);return {sequence:9};},
  });
  assert.deepEqual(res,[{type:'cancel',scheduleId:'0.0.4',txId:'tx-0.0.4',reason:'route-changed-in-window',audit:{sequence:9}}]);
  assert.ok(calls.some(c=>c[0]==='audit' && c[1]===4 && c[2]==='CANCELLED' && c[3]==='route-changed-in-window'));
  assert.ok(!calls.some(c=>c[1]===2 || c[1]===3));
});
test('после конца окна сторож останавливается; ошибка чтения не превращается в отмену',async()=>{
  let t=1_000_000;
  const res=await watchWindow([row(1,'PAY',1030)],{now:()=>t,sleep:async ms=>{t+=ms;},
    check:async()=>{throw new Error('rpc down');},cancel:async()=>{throw new Error('must not cancel');},audit:async()=>{}});
  assert.deepEqual(res,[]);
  assert.ok(t>=1_022_000);
});
