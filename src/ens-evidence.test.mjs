import test from 'node:test';
import assert from 'node:assert/strict';
import * as records from './ens-evidence.mjs';

const address = '0xe6838351700f73db143dfa6bb66b14200907b9d5';
const owner='0xa10162aab281754bb7017248cb6209cf69e1fca6';
const agent='0x9502fe1edd3e9e5047db2e846189e2fcbe39e644';
const resolver='0xeca0a2a4120f149c6cc9b770cc39f0e8169df7aa';
const example={blockNumber:15n,logIndex:2,transactionHash:'0xabc',args:{recordId:1n,coinType:2147483944n,addressBytes:address}};

test('берёт последнее событие именно записи адреса, а не совпавший старый адрес',()=>{
  assert.equal(typeof records.selectAddressUpdate,'function');
  const other='0x0000000000000000000000000000000000000001';
  const latest={...example,blockNumber:16n,args:{...example.args,addressBytes:other}};
  assert.throws(()=>records.selectAddressUpdate([latest,example],1n,address),/расходится/);
  assert.equal(records.selectAddressUpdate([latest,example],1n,other),latest);
});
test('не принимает данные чужой записи или другого coinType',()=>{
  assert.throws(()=>records.selectAddressUpdate([{...example,args:{...example.args,recordId:2n}}],1n,address),/события/);
  assert.throws(()=>records.selectAddressUpdate([{...example,args:{...example.args,coinType:60n}}],1n,address),/события/);
});
test('автор устанавливается только по tx.from и целевому резолверу',()=>{
  assert.equal(records.classifyAuthor({from:agent,to:resolver},resolver,owner,agent),'agent');
  assert.equal(records.classifyAuthor({from:owner,to:resolver},resolver,owner,agent),'owner');
  assert.equal(records.classifyAuthor({from:agent,to:owner},resolver,owner,agent),'unknown');
});

import { readAddressLogs } from "./ens-evidence.mjs";
test("pruned history falls back for the same bounded read", async()=>{const query={fromBlock:1n,toBlock:2n}; let seen; const primary={getLogs:async()=>{throw Object.assign(new Error("RPC Request failed"),{details:"pruned history unavailable"})}}; const archive={getChainId:async()=>11155111,getLogs:async q=>{seen=q;return ["log"]}}; assert.deepEqual(await readAddressLogs(query,primary,archive),["log"]); assert.equal(seen,query); await assert.rejects(readAddressLogs(query,{getLogs:async()=>{throw new Error("other failure")}},archive),/other failure/);});
