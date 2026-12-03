import assert from 'node:assert/strict';
import { AccountId,Client,ContractExecuteTransaction,Hbar,PrivateKey,TokenAssociateTransaction,TopicCreateTransaction,TopicMessageSubmitTransaction } from '@hiero-ledger/sdk';
import { createPublicClient,encodeFunctionData,http,isAddressEqual,parseAbi,toBytes } from 'viem';
import { hederaTestnet } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

const treasury = '0.0.11713644';
const alias = '0x68521ccf0fa909db98ed98af083656921b20407e';
const token = '0.0.5449';
const routerId = '0.0.19264';
const longZero = id => `0x${AccountId.fromString(id).toEvmAddress().replace(/^0x/,'')}`;
const path = [longZero('0.0.15058'),longZero(token)];
const abi = parseAbi([
  'function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[])',
  'function swapExactETHForTokens(uint256 amountOutMin,address[] path,address to,uint256 deadline) payable returns (uint256[])',
  'function balanceOf(address account) view returns (uint256)',
]);
const rpc = createPublicClient({chain:hederaTestnet,transport:http('https://testnet.hashio.io/api',{timeout:12_000,retryCount:1})});
const fee = Hbar.fromTinybars(100_000_000);
const print = x => console.log(JSON.stringify(x,(_,v)=>typeof v==='bigint'?String(v):v));
async function mirror(path) {
  const response = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/${path}`,{signal:AbortSignal.timeout(10_000)});
  if (!response.ok) throw new Error(`Mirror ${response.status}`);
  return response.json();
}
async function main() {
  assert.equal(await rpc.getChainId(),296);
  const amount = 50_000_000n;
  const router = longZero(routerId);
  const quote = (await rpc.readContract({address:router,abi,functionName:'getAmountsOut',args:[amount,path]}))[1];
  assert.ok(quote > 0n);
  print({step:'H7-quote',router,token,amountTinybar:amount,quote});
  if (process.argv[2] !== '--write-hedera-testnet') return;
  const secret = process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY;
  assert.ok(isAddressEqual(privateKeyToAccount(secret).address,alias));
  const key = PrivateKey.fromStringECDSA(secret.slice(2));
  const client = Client.forTestnet().setRequestTimeout(20_000).setMaxAttempts(3).setOperator(treasury,key);
  assert.equal(String(client.ledgerId),'testnet');
  const execute = async (tx,step) => {
    const submission = await tx.setMaxTransactionFee(fee).execute(client);
    const { transactionId } = submission;
    print({step,tx:transactionId.toString()});
    const receipt = await submission.getReceipt(client);
    assert.equal(receipt.status.toString(),'SUCCESS');
    return {receipt,transactionId};
  };
  try {
    const { tokens } = await mirror(`accounts/${treasury}/tokens?token.id=${token}`);
    if (!tokens.length) await execute(new TokenAssociateTransaction().setAccountId(treasury).setTokenIds([token]),'H7-associate');
    const balance = async () => BigInt((await mirror(`accounts/${treasury}/tokens?token.id=${token}`)).tokens?.[0]?.balance ?? 0);
    const before = await balance();
    const deadline = BigInt(Math.floor(Date.now()/1000) + 120);
    const data = encodeFunctionData({abi,functionName:'swapExactETHForTokens',args:[quote*98n/100n,path,alias,deadline]});
    const swap = await execute(new ContractExecuteTransaction().setContractId(routerId).setGas(240_000)
      .setPayableAmount(Hbar.fromTinybars(Number(amount))).setFunctionParameters(toBytes(data)),'H7-swap');
    let delta = 0n;
    for (let i=0;i<10;i++) {
      delta = (await balance())-before;
      if (delta >= quote*98n/100n) break;
      await new Promise(r=>setTimeout(r,2000));
    }
    assert.ok(delta >= quote*98n/100n);
    print({step:'H7-verified',token,delta,tx:swap.transactionId.toString()});
    const {receipt} = await execute(new TopicCreateTransaction().setTopicMemo('Pay Run testnet evidence').setSubmitKey(key.publicKey),'H8-topic');
    const topic = receipt.topicId.toString();
    const evidence = JSON.stringify({type:'payrun-testnet-swap',token,received:delta.toString(),tx:swap.transactionId.toString()});
    await execute(new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(evidence),'H8-submit');
    for (let i=0;i<10;i++) {
      const {messages} = await mirror(`topics/${topic}/messages?limit=1`);
      if (messages?.[0] && Buffer.from(messages[0].message,'base64').toString()===evidence) {
        print({step:'H8-verified',topic,sequence:messages[0].sequence_number,timestamp:messages[0].consensus_timestamp});
        return;
      }
      await new Promise(r=>setTimeout(r,2000));
    }
    throw new Error('HCS сообщение не появилось в mirror');
  } finally { client.close(); }
}
main().catch(error=>{ console.error(error.name,error.status?.toString() ?? error.shortMessage ?? String(error.message).split('\n')[0]); process.exitCode=1; });
