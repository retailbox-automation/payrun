import assert from 'node:assert/strict';
import {AccountId,Client,Hbar,PrivateKey,ScheduleCreateTransaction,ScheduleDeleteTransaction,ScheduleId,Timestamp,TransferTransaction} from '@hiero-ledger/sdk';
import {createPublicClient,createWalletClient,http} from 'viem';
import {hederaTestnet} from 'viem/chains';
import {privateKeyToAccount} from 'viem/accounts';
import {hip755Fees} from './hedera-policy.mjs';

const ownerId = '0.0.11713633';
const treasuryId = '0.0.11713644';
const recipient = '0.0.11713646';
const ownerAddress = '0x736fd71bb0ec50222a7dd94f2f3c5b070be17e7f';
const transport = http('https://testnet.hashio.io/api',{timeout:12_000,retryCount:1});
const rpc = createPublicClient({chain:hederaTestnet,transport});
const fee = Hbar.fromTinybars(100_000_000);
const tinybar = n => Hbar.fromTinybars(n);
const transferAmount = 100_000;
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
const print = x => console.log(JSON.stringify(x));
async function mirror(path,predicate = () => true,timeout = 30_000) {
  const until = Date.now() + timeout;
  let last;
  do {
    const res = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/${path}`,{signal:AbortSignal.timeout(9000)});
    if (res.ok) {
      last = await res.json();
      if (predicate(last)) return last;
    } else if (res.status !== 404 && res.status !== 429) throw new Error(`Mirror ${res.status}`);
    await delay(2000);
  } while (Date.now() < until);
  throw new Error(`Mirror: истекло ожидание ${path} (${last ? 'ответ без ожидаемого состояния' : 'без записи'})`);
}
async function main() {
  assert.equal(process.argv[2],'--write-hedera-testnet');
  const ownerSecret = process.env.HEDERA_TESTNET_OWNER_ECDSA_PRIVATE_KEY;
  const owner = privateKeyToAccount(ownerSecret);
  assert.equal(owner.address.toLowerCase(),ownerAddress);
  const treasurySecret = process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY;
  const treasury = privateKeyToAccount(treasurySecret);
  assert.equal(treasury.address.toLowerCase(),'0x68521ccf0fa909db98ed98af083656921b20407e');
  hip755Fees(await rpc.getChainId(),await rpc.getGasPrice());
  const client = Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3);
  assert.equal(String(client.ledgerId),'testnet');
  const ownerKey = PrivateKey.fromStringECDSA(ownerSecret.slice(2));
  const treasuryKey = PrivateKey.fromStringECDSA(treasurySecret.slice(2));
  client.setOperator(treasuryId,treasuryKey);
  const execute = async (tx,step) => {
    if (!tx.isFrozen()) tx.setMaxTransactionFee(fee);
    const submission = await tx.execute(client);
    print({step,tx:submission.transactionId.toString()});
    const receipt = await submission.getReceipt(client);
    assert.equal(receipt.status.toString(),'SUCCESS');
    return receipt;
  };
  const create = async (from,seconds,step) => {
    const expiry = Timestamp.fromDate(new Date(Date.now()+seconds*1000));
    const transfer = new TransferTransaction().addHbarTransfer(from,tinybar(-transferAmount)).addHbarTransfer(recipient,tinybar(transferAmount)).setMaxTransactionFee(fee);
    const creation = await new ScheduleCreateTransaction().setScheduledTransaction(transfer)
      .setWaitForExpiry(true).setExpirationTime(expiry).setAdminKey(treasuryKey.publicKey)
      .setPayerAccountId(AccountId.fromString(treasuryId)).setMaxTransactionFee(fee).freezeWith(client).sign(treasuryKey);
    const receipt = await execute(creation,step);
    assert.ok(receipt.scheduleId && receipt.scheduledTransactionId);
    const id = receipt.scheduleId.toString();
    const state = await mirror(`schedules/${id}`);
    assert.equal(state.wait_for_expiry,true);
    assert.equal(state.executed_timestamp,null);
    assert.equal(state.deleted,false);
    print({step,schedule:id,expiry:state.expiration_time,scheduledTx:receipt.scheduledTransactionId.toString()});
    return {id,scheduled:receipt.scheduledTransactionId.toString().split('?')[0].replace('@','-').replace(/\.(\d{9})$/,'-$1')};
  };
  try {
    const ownerState = await mirror(`accounts/${ownerId}`);
    if (!ownerState.key) {
      const ownerClient = Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3).setOperator(ownerId,ownerKey);
      try {
        const activation = await new TransferTransaction().addHbarTransfer(ownerId,tinybar(-1)).addHbarTransfer(recipient,tinybar(1)).setMaxTransactionFee(fee).execute(ownerClient);
        print({step:'H4a-activate-owner',tx:activation.transactionId.toString()});
        assert.equal((await activation.getReceipt(ownerClient)).status.toString(),'SUCCESS');
        await mirror(`accounts/${ownerId}`,x => x.key != null);
      } finally { ownerClient.close(); }
    }
    if (!(await mirror(`accounts/${treasuryId}`)).key) {
      await execute(new TransferTransaction().addHbarTransfer(treasuryId,tinybar(-1)).addHbarTransfer(recipient,tinybar(1)),'H4a-activate-treasury');
      await mirror(`accounts/${treasuryId}`,x => x.key != null);
    }
    const hold = await create(ownerId,85,'H4a-create-hold');
    const to = `0x${ScheduleId.fromString(hold.id).toSolidityAddress()}`;
    const wallet = createWalletClient({account:owner,chain:hederaTestnet,transport});
    const hash = await wallet.sendTransaction({to,data:'0x06d15889',...hip755Fees(await rpc.getChainId(),await rpc.getGasPrice())});
    print({step:'H4a-sign',hash,schedule:hold.id});
    assert.equal((await rpc.waitForTransactionReceipt({hash,timeout:65_000})).status,'success');
    const cancelled = await create(treasuryId,110,'H3-create-cancellable');
    const deletion = await new ScheduleDeleteTransaction().setScheduleId(cancelled.id).setMaxTransactionFee(fee).freezeWith(client).sign(treasuryKey);
    await execute(deletion,'H3-delete');
    const gone = await mirror(`schedules/${cancelled.id}`,x => x.deleted);
    assert.equal(gone.executed_timestamp,null);
    print({step:'H3-verified',schedule:cancelled.id,deleted:gone.deleted,executed:gone.executed_timestamp});
    const ran = await mirror(`schedules/${hold.id}`,x => x.executed_timestamp !== null,130_000);
    const tx = await mirror(`transactions/${hold.scheduled}?scheduled=true`,x => x.transactions?.some(t => t.scheduled));
    const executed = tx.transactions.find(t => t.scheduled);
    assert.equal(executed.result,'SUCCESS');
    assert.ok(executed.transfers.some(t => t.account===recipient && t.amount===transferAmount));
    print({step:'H4a-H2-verified',schedule:hold.id,scheduledTx:hold.scheduled,executed:ran.executed_timestamp,expiry:ran.expiration_time,recipient,amountTinybar:transferAmount});
  } finally { client.close(); }
}
main().catch(error => { console.error(error.name,error.status?.toString() ?? error.shortMessage ?? String(error.message).split('\n')[0]); process.exitCode=1; });
