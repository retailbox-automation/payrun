import test from 'node:test';
import assert from 'node:assert/strict';
import * as h from './hedera-actions.mjs';
import {AccountId,TransactionId} from '@hiero-ledger/sdk';
import {proto} from '@hiero-ledger/proto';

test('свап на точную сумму имеет ограничение входа, абсолютный потолок и запас',()=>{
  assert.equal(typeof h.maxSwapInput,'function');
  assert.equal(h.maxSwapInput(1_000_000n),1_020_000n);
  assert.throws(()=>h.maxSwapInput(100_000_000n),/предел/);
  assert.throws(()=>h.maxSwapInput(0n),/предел/);
});
test('в HTS сумма остаётся в минимальных единицах, HOLD не полагается на allowance',async()=>{
  const base={token:'0.0.5449',owner:'0.0.10',recipient:'0.0.7',units:50_000n,memo:'demo'};
  for(const mode of ['allowance','owner']) {
    const tx=h.scheduledTransfer({...base,mode}).setTransactionId(TransactionId.generate(base.owner)).setNodeAccountIds([AccountId.fromString('0.0.3')]).freeze();
    const wire=proto.TransactionList.decode(await tx.toBytesAsync()).transactionList[0];
    const transfers=proto.TransactionBody.decode(proto.SignedTransaction.decode(wire.signedTransactionBytes).bodyBytes).cryptoTransfer.tokenTransfers[0].transfers;
    assert.deepEqual(transfers.map(x=>[String(x.accountID.accountNum),String(x.amount),Boolean(x.isApproval)]),[['7','50000',false],['10','-50000',mode==='allowance']]);
  }
  assert.throws(()=>h.scheduledTransfer({...base,mode:'model'}),/режим/);
});
test('получатель принимает токен по связи или по автоассоциации; удалённый — никогда',()=>{
  assert.equal(h.canReceive({deleted:false,max_automatic_token_associations:0},[{token_id:'0.0.5449'}]),true);
  assert.equal(h.canReceive({deleted:false,max_automatic_token_associations:-1},[]),true);
  assert.equal(h.canReceive({deleted:false,max_automatic_token_associations:0},[]),false);
  assert.equal(h.canReceive({deleted:true,max_automatic_token_associations:-1},[]),false);
});
test('мандат — остаток allowance владельца казначею на этот токен; чужие строки не считаются',()=>{
  const a={owner:'0.0.11713633',spender:'0.0.11713644',token_id:'0.0.5449',amount:120000,amount_granted:200000};
  assert.equal(h.mandateFrom([a]),120000n);
  assert.equal(h.mandateFrom([{...a,spender:'0.0.9'}]),0n);
  assert.equal(h.mandateFrom([]),0n);
  assert.throws(()=>h.mandateFrom([a,a]),/Неоднозначный/);
});
test('гард: подпись SDK асинхронна — каждый .sign(key) дожидается await, иначе execute получает промис',async()=>{
  const {readFileSync}=await import('node:fs');
  for (const file of ['./hedera-actions.mjs','../scripts/route-change.mjs']) {
    const src=readFileSync(new URL(file,import.meta.url),'utf8');
    const calls=[...src.matchAll(/new (Schedule\w+|AccountCreate)Transaction\(\)[^;]*?\.sign\(/g)];
    assert.ok(calls.length>0, `в ${file} нет подписей — гард не видит код`);
    for (const m of calls) assert.match(src.slice(Math.max(0,m.index-6),m.index),/await\s*$/,`${file}: .sign() без await`);
  }
});
