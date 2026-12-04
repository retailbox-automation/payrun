import {AccountId,Client,ContractExecuteTransaction,Hbar,PrivateKey,ScheduleCreateTransaction,ScheduleDeleteTransaction,Timestamp,TopicMessageSubmitTransaction,TransferTransaction} from '@hiero-ledger/sdk';
import {createPublicClient,encodeFunctionData,http,isAddressEqual,parseAbi,toBytes} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {hederaTestnet} from 'viem/chains';

const token='0.0.5449', routerId='0.0.19264';
const owner='0.0.11713633',treasury='0.0.11713644';
const alias='0x68521ccf0fa909db98ed98af083656921b20407e';
const toEvm=id=>`0x${AccountId.fromString(id).toEvmAddress().replace(/^0x/,'')}`;
const path=[toEvm('0.0.15058'),toEvm(token)];
const abi=parseAbi(['function getAmountsIn(uint256,address[]) view returns (uint256[])',
  'function swapETHForExactTokens(uint256,address[],address,uint256) payable returns (uint256[])']);
const fee=Hbar.fromTinybars(200_000_000); // fee ceiling; testnet fees are priced in USD, so in HBAR they float
const rpc=createPublicClient({chain:hederaTestnet,transport:http('https://testnet.hashio.io/api',{timeout:12000,retryCount:1})});
const mirror='https://testnet.mirrornode.hedera.com/api/v1/';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const json=x=>JSON.stringify(x,(_,v)=>typeof v==='bigint'?String(v):v);

export function maxSwapInput(quote) {
  if (typeof quote!=='bigint' || quote<=0n || (quote*102n+99n)/100n>50_000_000n) throw new RangeError('Котировка за пределом 0.5 тестового HBAR');
  return (quote*102n+99n)/100n;
}
export function scheduledTransfer({token,owner,recipient,units,memo,mode}) {
  if (!['allowance','owner'].includes(mode)) throw new Error('Неизвестный режим расписания');
  if (typeof units!=='bigint' || units<=0n || units>1_000_000n || owner===recipient || !/^0\.0\.\d+$/.test(recipient)) {
    throw new Error('Перевод вне тестового мандата');
  }
  const tx=new TransferTransaction().setMaxTransactionFee(fee).setTransactionMemo(memo);
  if (mode==='allowance') tx.addApprovedTokenTransfer(token,owner,-units);
  else tx.addTokenTransfer(token,owner,-units);
  return tx.addTokenTransfer(token,recipient,units);
}
// Получатель может принять токен: связь уже есть или аккаунт ассоциирует токены сам (max_automatic_token_associations = -1).
export function canReceive(account,relations) {
  if (!account || account.deleted!==false) return false;
  if (Array.isArray(relations) && relations.some(t=>t.token_id===token)) return true;
  return account.max_automatic_token_associations===-1;
}
// Мандат казначея = остаток allowance владельца на токен; его держит сеть, а не наш код.
export function mandateFrom(allowances,{owner:o=owner,spender=treasury,tokenId=token}={}) {
  const match=(allowances??[]).filter(a=>a.owner===o && a.spender===spender && a.token_id===tokenId);
  if (match.length>1) throw new Error('Неоднозначный мандат');
  return match.length ? BigInt(match[0].amount) : 0n;
}
export async function readMandate() {
  return mandateFrom((await mirrored(`accounts/${owner}/allowances/tokens?spender.id=${treasury}&token.id=${token}`)).allowances);
}
async function mirrored(route) {
  const response=await fetch(mirror+route,{signal:AbortSignal.timeout(10_000)});
  if (!response.ok) throw new Error(`Hedera mirror HTTP ${response.status}`);
  return response.json();
}
export async function makeHederaActions({testnetConfirmed,treasurySecret,topic,revalidate,onTx,windowSeconds=90,holdWindowSeconds=windowSeconds}) {
  if (!Number.isInteger(windowSeconds) || windowSeconds<30 || windowSeconds>600) throw new RangeError('Окно отмены: 30–600 с');
  if (!Number.isInteger(holdWindowSeconds) || holdWindowSeconds<30 || holdWindowSeconds>86_400) throw new RangeError('Срок ожидания подписи: 30 с – 24 ч');
  if (testnetConfirmed!==true || await rpc.getChainId()!==296) throw new Error('Разрешён только явный Hedera testnet');
  if (topic!=='0.0.11717624') throw new Error('Не наш топик testnet');
  if (!isAddressEqual(privateKeyToAccount(treasurySecret).address,alias)) throw new Error('Не наш тестовый казначей');
  const key=PrivateKey.fromStringECDSA(treasurySecret.slice(2));
  const client=Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3).setOperator(treasury,key);
  if (String(client.ledgerId)!=='testnet') {client.close();throw new Error('Неверный SDK ledger ID');}
  const send=async (tx,step)=>{
    const result=await tx.execute(client);
    const txId=result.transactionId.toString();
    onTx({step,txId});
    const receipt=await result.getReceipt(client);
    if (receipt.status.toString()!=='SUCCESS') throw new Error(`${step}: ${receipt.status}`);
    return {receipt,txId};
  };
  const tokenBalance=async id=>{
    const tokens=(await mirrored(`accounts/${id}/tokens?token.id=${token}`)).tokens;
    if (!Array.isArray(tokens)||tokens.length!==1||tokens[0].token_id!==token) throw new Error('Токен не ассоциирован или не прочитан');
    return BigInt(tokens[0].balance);
  };
  return {
    close:()=>client.close(),revalidate,
    swap:async units=>{
      if (typeof units!=='bigint'||units<1n||units>1_000_000n) throw new Error('Сумма обмена вне тестового мандата');
      const [quote]=await rpc.readContract({address:toEvm(routerId),abi,functionName:'getAmountsIn',args:[units,path]});
      const max=maxSwapInput(quote),before=await tokenBalance(treasury);
      const deadline=BigInt(Math.floor(Date.now()/1000)+90);
      const data=encodeFunctionData({abi,functionName:'swapETHForExactTokens',args:[units,path,alias,deadline]});
      const {txId}=await send(new ContractExecuteTransaction().setContractId(routerId).setGas(280_000)
        .setPayableAmount(Hbar.fromTinybars(Number(max))).setFunctionParameters(toBytes(data)).setMaxTransactionFee(fee),'swap');
      for(let i=0;i<10;i++){
        const received=await tokenBalance(treasury)-before;
        if (received===units) {
          const replenished=await send(new TransferTransaction().addTokenTransfer(token,treasury,-units)
            .addTokenTransfer(token,owner,units).setMaxTransactionFee(fee),'fund-allowance-treasury');
          return {txId,received,maxInputTinybar:max,fundingTx:replenished.txId};
        }
        await pause(1500);
      }
      throw new Error('Свап не подтверждён по балансу; расписания не созданы');
    },
    schedule:async (row,mode)=>{
      const recipient=row.evidence.accountId;
      if (await revalidate(row)!==true) throw new Error(`Снимок ENS устарел для ${row.id}`);
      const [account,relations]=await Promise.all([mirrored(`accounts/${recipient}`),mirrored(`accounts/${recipient}/tokens?token.id=${token}`)]);
      if (!canReceive(account,relations.tokens)) throw new Error(`Получатель ${recipient} не может принять токен`);
      const transfer=scheduledTransfer({token,owner,recipient,units:row.required,memo:`payrun:${row.id}`,mode});
      const expiry=Timestamp.fromDate(new Date(Date.now()+(mode==='owner'?holdWindowSeconds:windowSeconds)*1000));
      const tx=await new ScheduleCreateTransaction().setScheduledTransaction(transfer).setWaitForExpiry(true)
        .setExpirationTime(expiry).setPayerAccountId(AccountId.fromString(treasury)).setAdminKey(key.publicKey)
        .setMaxTransactionFee(fee).freezeWith(client).sign(key);
      const {txId,receipt}=await send(tx,`schedule-${mode}`);
      if (!receipt.scheduleId || !receipt.scheduledTransactionId) throw new Error('Нет ID расписания в receipt');
      return {txId,scheduleId:receipt.scheduleId.toString(),scheduledTxId:receipt.scheduledTransactionId.toString(),expiry:expiry.toString(),mode};
    },
    cancel:async scheduleId=>{
      if (!/^0\.0\.\d+$/.test(scheduleId)) throw new Error('Неверный ID расписания');
      const {txId}=await send(await new ScheduleDeleteTransaction().setScheduleId(scheduleId).setMaxTransactionFee(fee).freezeWith(client).sign(key),'cancel');
      return {txId,scheduleId};
    },
    audit:async record=>{
      const message=json({id:record.id,disposition:record.disposition,units:record.required,reason:String(record.reason).slice(0,200),
        ensHash:record.evidence?.ensHash??null,scheduleId:record.payout?.scheduleId??null,swapTx:record.trade?.txId??null,
        event:record.event??null});
      const {receipt}=await send(new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(message).setMaxTransactionFee(fee),'audit');
      return {topic,sequence:Number(receipt.topicSequenceNumber)};
    },
  };
}
