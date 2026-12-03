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
