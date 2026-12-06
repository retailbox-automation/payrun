// Configure the governed account and run the review-before-settle flow on gov.payrun.eth.
//   node scripts/bloxchain/pending.mjs guard   [--write-sepolia]  register grantSetterRoles(bytes,address) and whitelist only the isolated resolver
//   node scripts/bloxchain/pending.mjs roles   [--write-sepolia]  role PAYEE_AGENT: may only REQUEST; OWNER_ROLE: direct approve/cancel; no meta-approve
//   node scripts/bloxchain/pending.mjs request [--write-sepolia]  the agent asks for the address-writing permission (time-locked, 24 h)
//   node scripts/bloxchain/pending.mjs approve [--write-sepolia]  the owner approves the matured request directly
// Without --write-sepolia every step only reads and simulates.
// Env: SEPOLIA_OWNER_PRIVATE_KEY, BLOX_SEPOLIA_BROADCASTER_PRIVATE_KEY, SEPOLIA_AGENT_DESIGN_PRIVATE_KEY.
// guard and roles are owner-signed meta-transactions sent by the broadcaster (estimate on the Tenderly
// gateway, broadcast on PublicNode). The internal gas allowance matters: the guard batch FAILED inside
// a successful outer receipt at 1M and COMPLETED at 3M; the role batch used 5M. Always read the inner status.
import assert from 'node:assert/strict';
process.on('uncaughtException',e=>{ console.error(e.name,(e.shortMessage??e.message).split('\n')[0]); process.exit(1); });
import * as v from 'viem';
import { packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import abi from '@bloxchain/sdk/abi/BasicAccount.abi.json' with { type: 'json' };
import { rpc, permissioned, ur, send } from '../../spike/ens-v2.mjs';
const account='0xd328a57225c2132B36cF3764C33858345b3A4a4a';
const resolver='0x9B16CbdD90cf2aaAC0C546fAbEc99dD73023F740';
const name='gov.payrun.eth';
const owner=privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
const broadcaster=privateKeyToAccount(process.env.BLOX_SEPOLIA_BROADCASTER_PRIVATE_KEY);
const agent=privateKeyToAccount(process.env.SEPOLIA_AGENT_DESIGN_PRIVATE_KEY);
const argsAbi=(spec,values)=>v.encodeAbiParameters(v.parseAbiParameters(spec),values);
const sig=v.toFunctionSelector;
const digest=s=>v.keccak256(v.stringToHex(s));
const grantSignature='grantSetterRoles(bytes,address)';
const grant=sig(grantSignature), request=sig('executeWithTimeLock(address,uint256,bytes4,bytes,uint256,bytes32)');
const ownerRole=digest('OWNER_ROLE'), agentRole=digest('PAYEE_AGENT'), broadcasterRole=digest('BROADCASTER_ROLE');
const equal=v.isAddressEqual;
const read=(functionName,args=[],caller=owner.address)=>rpc.readContract({address:account,abi,functionName,args,account:caller});
const permRead=(functionName,args)=>rpc.readContract({address:resolver,abi:permissioned.abi,functionName,args});
const wire=v.toHex(packetToBytes(name));
const setter=v.encodeFunctionData({abi:permissioned.abi,functionName:'setAddress',args:[wire,2147483944n,'0x0000000000000000000000000000000000b2bc59']});
const batchAbi='(uint8 actionType, bytes data)[]';
const status=x=>Number(x.status);
const write=process.argv[3]==='--write-sepolia';
const step=process.argv[2];
assert(['guard','roles','request','approve'].includes(step));
assert.equal(await rpc.getChainId(),11155111);
assert(equal(await read('owner'),owner.address));
assert.equal(await read('getTimeLockPeriodSec'),86400n);
assert((await read('getBroadcasters')).some(x=>equal(x,broadcaster.address)));
assert(equal(await rpc.getEnsResolver({name,universalResolverAddress:ur.address}),resolver));
const [,resource,role]=await permRead('decodeSetter',[setter]);
if(step!=='approve') assert.equal(await permRead('hasRoles',[resource,role,agent.address]),false);
const emit=(x)=>console.log(JSON.stringify(x,(_,y)=>typeof y==='bigint'?String(y):y));
function grantFor(roleHash,functionSelector,grantedActionsBitmap){
  return {actionType:4,data:argsAbi('bytes32, (bytes4 functionSelector,uint16 grantedActionsBitmap,bytes4[] handlerForSelectors)',[roleHash,{functionSelector,grantedActionsBitmap,handlerForSelectors:[functionSelector]}])};
}
async function configure(kind, actions) {
  const guard=kind==='guard';
  const method=guard?'guardConfigBatchRequestAndApprove':'roleConfigBatchRequestAndApprove';
  const execution=sig(guard?'executeGuardConfigBatch((uint8,bytes)[])':'executeRoleConfigBatch((uint8,bytes)[])');
  const handler=sig(abi.find(x=>x.name===method));
  const params=await read('createMetaTxParams',[account,handler,3,900n,0n,owner.address]);
  const operation=digest(guard?'CONTROLLER_CONFIG_BATCH':'ROLE_CONFIG_BATCH');
  const executionParams=argsAbi(batchAbi,[actions]);
  const unsigned=await read('generateUnsignedMetaTransactionForNew',[owner.address,account,0n,guard?3_000_000n:5_000_000n,operation,execution,executionParams,params]);
  assert(equal(unsigned.params.signer,owner.address) && equal(unsigned.params.handlerContract,account));
  assert.equal(unsigned.params.chainId,11155111n);
  assert.equal(unsigned.params.action,3);
  assert.equal(unsigned.params.handlerSelector,handler);
  assert.equal(unsigned.txRecord.params.executionParams,executionParams);
  const signature=await owner.sign({hash:unsigned.message});
  assert(equal(await v.recoverAddress({hash:unsigned.message,signature}),owner.address));
  const a={...unsigned,signature};
  const sim=await rpc.simulateContract({address:account,abi,functionName:method,args:[a],account:broadcaster});
  const txId=sim.result;
  emit({kind,actions:actions.length,simulatedId:txId,ready:true});
  if(!write) return;
  const transport=v.http('https://sepolia.gateway.tenderly.co',{timeout:12000,retryCount:0});
  const check=v.createPublicClient({chain:sepolia,transport});
  const tx={account:broadcaster,to:account,data:v.encodeFunctionData({abi,functionName:method,args:[a]})};
  const [id,rawGas,block,balance]=await Promise.all([check.getChainId(),check.estimateGas(tx),check.getBlock(),check.getBalance({address:broadcaster.address})]);
  assert.equal(id,11155111);
  const gas=(rawGas*115n+99n)/100n, maxPriorityFeePerGas=1000000n, maxFeePerGas=block.baseFeePerGas*3n+maxPriorityFeePerGas;
  emit({kind,rawGas,gas,maxFeePerGas,balance});
  // Separate ceiling for configuration batches; the ENS payout path and its limits are unchanged.
  assert(gas<=15_000_000n && gas*maxFeePerGas<=100000000000000n && gas*maxFeePerGas<=balance);
  const relay=v.http('https://ethereum-sepolia-rpc.publicnode.com',{timeout:12000,retryCount:0});
  assert.equal(await rpc.getChainId(),11155111);
  const [latest,nonce]=await Promise.all(['latest','pending'].map(blockTag=>rpc.getTransactionCount({address:broadcaster.address,blockTag})));
  assert.equal(latest,nonce);
  const wallet=v.createWalletClient({account:broadcaster,chain:sepolia,transport:relay});
  const hash=await wallet.sendTransaction({...tx,gas,maxFeePerGas,maxPriorityFeePerGas,nonce}); emit({kind,hash});
  const receipt=await check.waitForTransactionReceipt({hash,timeout:90000});
  assert.equal(receipt.status,'success');
  const record=await read('getTransaction',[txId]);
  assert.equal(status(record),5,`internal ${kind} state ${record.status}`);
  assert.equal(record.params.operationType,operation);
  emit({kind,txId,hash:receipt.transactionHash,status:'COMPLETED'});
}
if(step==='guard') {
  await configure(step,[{actionType:2,data:argsAbi('string,string,uint8[]',[grantSignature,'PAYEE_GRANT',[0,1,2]])},{actionType:0,data:argsAbi('bytes4,address',[grant,resolver])}]);
  if(write) {
    const whitelist=await read('getFunctionWhitelistTargets',[grant]);
    assert.deepEqual(whitelist.map(x=>x.toLowerCase()),[resolver.toLowerCase()]);
  }
}
if(step==='roles') {
  assert((await read('getFunctionWhitelistTargets',[grant])).some(x=>equal(x,resolver)));
  await configure(step,[{actionType:0,data:argsAbi('string,uint256',['PAYEE_AGENT',1n])},{actionType:2,data:argsAbi('bytes32,address',[agentRole,agent.address])},grantFor(agentRole,request,1),grantFor(agentRole,grant,1),grantFor(ownerRole,grant,6)]);
  if(write){
    for(const [r,bits] of [[agentRole,1],[ownerRole,6],[broadcasterRole,0]]){
      const row=(await read('getActiveRolePermissions',[r])).find(x=>x.functionSelector===grant);
      assert.equal(row?.grantedActionsBitmap??0,bits);
    }
  }
}
if(step==='request') {
  const list=await read('getPendingTransactions');
  assert.equal(list.length,0);
  const argv=[resolver,0n,grant,argsAbi('bytes,address',[setter,agent.address]),300000n,digest('PAYEE_GRANT')];
  const sim=await rpc.simulateContract({address:account,abi,functionName:'executeWithTimeLock',args:argv,account:agent});
  emit({step,simulatedId:sim.result});
  if(write){
    const receipt=await send(agent,'blox-first-request',{to:account,data:v.encodeFunctionData({abi,functionName:'executeWithTimeLock',args:argv})});
    const block=await rpc.getBlock({blockNumber:receipt.blockNumber});
    const ids=await read('getPendingTransactions'); assert.deepEqual(ids,[sim.result]);
    const record=await read('getTransaction',ids);
    assert.equal(status(record),1); assert.equal(record.releaseTime,block.timestamp+86400n);
    assert(equal(record.params.target,resolver) && equal(record.params.requester,agent.address));
    assert.equal(record.params.executionSelector,grant); assert.equal(record.params.executionParams,argv[3]);
    assert.equal(await permRead('hasRoles',[resource,role,agent.address]),false);
    emit({step,account,resolver,hash:receipt.transactionHash,txId:ids[0],sentAt:new Date(Number(block.timestamp)*1000).toISOString(),releaseTime:new Date(Number(record.releaseTime)*1000).toISOString(),status:'PENDING'});
  }
}
if(step==='approve') {
  // Direct approval by the owner (EXECUTE_TIME_DELAY_APPROVE). Before the release time the account
  // reverts with BeforeReleaseTime; any other caller reverts with NoPermission.
  const txId=BigInt(process.env.BLOX_REQUEST_ID ?? '4');
  const record=await read('getTransaction',[txId]);
  assert.equal(status(record),1,`request ${txId} is not PENDING`);
  const now=(await rpc.getBlock()).timestamp;
  emit({step,txId,releaseTime:new Date(Number(record.releaseTime)*1000).toISOString(),mature:now>=record.releaseTime});
  if(write){
    assert(now>=record.releaseTime,'request has not reached its release time');
    await rpc.simulateContract({address:account,abi,functionName:'approveTimeLockExecution',args:[txId],account:owner});
    const receipt=await send(owner,'blox-approve',{to:account,data:v.encodeFunctionData({abi,functionName:'approveTimeLockExecution',args:[txId]})});
    assert.equal(status(await read('getTransaction',[txId])),5);
    assert.equal(await permRead('hasRoles',[resource,role,agent.address]),true);
    emit({step,txId,hash:receipt.transactionHash,status:'COMPLETED',hasRoles:true});
  }
}
