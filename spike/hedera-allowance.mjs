import assert from 'node:assert/strict';
import {AccountAllowanceApproveTransaction,AccountId,Client,Hbar,PrivateKey,ScheduleCreateTransaction,Timestamp,TokenAssociateTransaction,TransferTransaction} from '@hiero-ledger/sdk';
import { createPublicClient,http } from 'viem';
import { hederaTestnet } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

const [owner,agent,token] = ['0.0.11713633','0.0.11713644','0.0.5449'];
const fee = Hbar.fromTinybars(100_000_000);
const M = 'https://testnet.mirrornode.hedera.com/api/v1/';
const pause = ms => new Promise(r=>setTimeout(r,ms));
const print = x=>console.log(JSON.stringify(x));
async function mirror(route) {
  const r = await fetch(M+route,{signal:AbortSignal.timeout(9000)});
  if (r.status===404) return null;
  if (!r.ok) throw new Error(`Mirror ${r.status}`);
  return r.json();
}
async function wait(fn,timeout=120_000) {
  const until=Date.now()+timeout;
  do {const result=await fn();if(result)return result;await pause(2000);} while(Date.now()<until);
  throw new Error('Истекло ожидание данных mirror');
}
async function main() {
  assert.equal(process.argv[2],'--write-hedera-testnet');
  const rpc=createPublicClient({chain:hederaTestnet,transport:http('https://testnet.hashio.io/api',{timeout:12000})});
  assert.equal(await rpc.getChainId(),296);
  const [ownerSecret,agentSecret]=[process.env.HEDERA_TESTNET_OWNER_ECDSA_PRIVATE_KEY,process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY];
  assert.equal(privateKeyToAccount(ownerSecret).address.toLowerCase(),'0x736fd71bb0ec50222a7dd94f2f3c5b070be17e7f');
  assert.equal(privateKeyToAccount(agentSecret).address.toLowerCase(),'0x68521ccf0fa909db98ed98af083656921b20407e');
  const ownerKey=PrivateKey.fromStringECDSA(ownerSecret.slice(2));
  const agentKey=PrivateKey.fromStringECDSA(agentSecret.slice(2));
  const make=(id,key)=>Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3).setOperator(id,key);
  const o=make(owner,ownerKey),a=make(agent,agentKey);
  assert.equal(String(o.ledgerId),'testnet');assert.equal(String(a.ledgerId),'testnet');
  const execute=async (client,tx,step)=>{
    const response=await tx.setMaxTransactionFee(fee).execute(client);
    print({step,tx:response.transactionId.toString()});
    return response.getReceipt(client);
  };
  const balance=async id=>(await mirror(`accounts/${id}/tokens?token.id=${token}`))?.tokens?.[0];
  try {
    if (!await balance(owner)) await execute(o,new TokenAssociateTransaction().setAccountId(owner).setTokenIds([token]),'H5-assoc-owner');
    const funds=await balance(owner);
    if ((funds?.balance??0)<100_000) {
      await execute(a,new TransferTransaction().addTokenTransfer(token,agent,-200_000).addTokenTransfer(token,owner,200_000),'H5-fund-owner');
      await wait(async()=> (await balance(owner))?.balance>=200_000,15000);
    }
    const before=(await balance(owner)).balance;
    const allowance=50_000;
    await execute(o,new AccountAllowanceApproveTransaction().approveTokenAllowance(token,owner,agent,allowance),'H5-approve');
    const scheduled = async (quantity,memo) => {
      const tx=new TransferTransaction().addApprovedTokenTransfer(token,owner,-quantity).addTokenTransfer(token,agent,quantity).setMaxTransactionFee(fee).setTransactionMemo(memo);
      const create=new ScheduleCreateTransaction().setScheduledTransaction(tx).setWaitForExpiry(true)
        .setExpirationTime(Timestamp.fromDate(new Date(Date.now()+65_000))).setPayerAccountId(AccountId.fromString(agent));
      const receipt=await execute(a,create,memo);
      assert.ok(receipt.scheduleId && receipt.scheduledTransactionId);
      const id=receipt.scheduledTransactionId.toString().split('?')[0].replace('@','-').replace(/\.(\d{9})$/,'-$1');
      print({step:memo,schedule:receipt.scheduleId.toString(),expectedQuantity:quantity,scheduledTx:id});
      return {id,schedule:receipt.scheduleId.toString()};
    };
    const bad=await scheduled(allowance+1,'H5-over-limit');
    const good=await scheduled(allowance,'H5-within-limit');
    const result=({id})=>wait(async()=> (await mirror(`transactions/${id}?scheduled=true`))?.transactions?.find(t=>t.scheduled));
    const [blocked,paid]=await Promise.all([result(bad),result(good)]);
    print({step:'H5-execution-results',blocked:blocked.result,paid:paid.result,blockedAt:blocked.consensus_timestamp,paidAt:paid.consensus_timestamp,bad,good});
    assert.equal(blocked.result,'AMOUNT_EXCEEDS_ALLOWANCE');
    assert.equal(paid.result,'SUCCESS');
    assert.ok(paid.token_transfers?.some(t=>t.account===owner&&t.token_id===token&&t.amount===-allowance&&t.is_approval));
    assert.ok(paid.token_transfers?.some(t=>t.account===agent&&t.token_id===token&&t.amount===allowance));
    const after=await wait(async()=> {const x=(await balance(owner))?.balance;return x===before-allowance ? x : null;},20000);
    print({step:'H5-verified',ownerBalanceBefore:before,ownerBalanceAfter:after,limit:allowance});
  } finally {o.close();a.close();}
}
main().catch(error=>{console.error(error.name,error.status?.toString()??error.shortMessage??String(error.message).split('\n')[0]);process.exitCode=1;});
