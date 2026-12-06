import { createPublicClient, http, decodeFunctionResult, encodeFunctionData, isAddress, isAddressEqual, parseAbi, parseAbiItem, toHex } from 'viem';
import { namehash, normalize, packetToBytes } from 'viem/ens';
import { permissioned, rpc, ur } from '../spike/ens-v2.mjs';
import { assertSepolia } from '../spike/sepolia.mjs';
import { hederaTestnetCoinType, hederaTestnetAsset } from '../spike/payment-record.mjs';

const archiveLogs = createPublicClient({transport:http('https://sepolia.gateway.tenderly.co',{timeout:8000,retryCount:0})});
export async function readAddressLogs(query,primary=rpc,archive=archiveLogs) {
  try { return await primary.getLogs(query); }
  catch (e) {
    if (!/pruned history unavailable/i.test(`${e?.details??''} ${e?.message??''}`)) throw e;
    assertSepolia(await archive.getChainId());
    return archive.getLogs(query);
  }
}

const addressEvent = parseAbiItem('event AddressUpdated(uint256 indexed recordId,uint256 coinType,bytes addressBytes)');
const recordAbi = parseAbi(['function getRecordId(bytes32) view returns (uint256)']);
export function selectAddressUpdate(logs,recordId,address) {
  const matching = logs.filter(log=>!log.removed && log.blockNumber!=null && log.logIndex!=null && log.transactionHash
    && log.args.recordId===recordId && log.args.coinType===hederaTestnetCoinType);
  const latest = matching.reduce((last,it)=>!last || it.blockNumber>last.blockNumber
    || (it.blockNumber===last.blockNumber && it.logIndex>last.logIndex) ? it : last,null);
  if (!latest) throw new Error('Нет события смены адреса для записи ENS');
  if (!equalAddress(latest.args.addressBytes,address)) throw new Error('Актуальный адрес ENS расходится с последним событием');
  return latest;
}
const equalAddress = (a,b) => typeof a==='string' && typeof b==='string' && isAddress(a,{strict:false}) && isAddress(b,{strict:false}) && isAddressEqual(a,b);
export function classifyAuthor(tx,resolver,owner,agent) {
  if (!equalAddress(tx.to,resolver)) return 'unknown';
  if (equalAddress(tx.from,owner)) return 'owner';
  if (equalAddress(tx.from,agent)) return 'agent';
  return 'unknown';
}

export async function observeName({name,resolver:expectedResolver,owner,agent,firstBlock}, tokenEvmAddress) {
  assertSepolia(await rpc.getChainId());
  const normalized = normalize(name);
  const node = namehash(normalized);
  const wire = toHex(packetToBytes(normalized));
  // Read two blocks below the head: the public RPC is load-balanced and a lagging backend rejects the very newest block.
  const head = await rpc.getBlockNumber();
  const tip = await rpc.getBlock({blockNumber:head-2n});
  if (Math.abs(Math.floor(Date.now()/1000)-Number(tip.timestamp))>120) throw new Error('Узел Sepolia отдаёт устаревший блок');
  const resolver = await rpc.getEnsResolver({name:normalized,blockNumber:tip.number,universalResolverAddress:ur.address});
  if (!equalAddress(resolver,expectedResolver) || typeof firstBlock!=='bigint' || tip.number<firstBlock) {
    throw new Error('Не подтверждены резолвер и диапазон истории имени');
  }
  const registryRead = async (functionName,args) => {
    const [data,resolvedBy] = await rpc.readContract({...ur,functionName:'resolve',blockNumber:tip.number,
      args:[wire,encodeFunctionData({abi:permissioned.abi,functionName,args})]});
    if (!equalAddress(resolvedBy,resolver)) throw new Error('Ответ пришёл не из резолвера получателя');
    return decodeFunctionResult({abi:permissioned.abi,functionName,data});
  };
  const [address,preference,recordId] = await Promise.all([
    registryRead('addr',[node,hederaTestnetCoinType]), registryRead('data',[node,'payment-preference']),
    rpc.readContract({address:resolver,abi:recordAbi,functionName:'getRecordId',args:[node],blockNumber:tip.number}),
  ]);
  if (!equalAddress(address,address) || !recordId) throw new Error('Не прочитан платёжный адрес ENS');
  let event;
  for (let to=tip.number; to>=firstBlock;) {
    const from=to-4999n>firstBlock?to-4999n:firstBlock;
    const logs=await readAddressLogs({address:resolver,event:addressEvent,args:{recordId},fromBlock:from,toBlock:to,strict:true});
    if (logs.some(x=>x.args.coinType===hederaTestnetCoinType)) {
      event=selectAddressUpdate(logs,recordId,address);
      break;
    }
    to=from-1n;
  }
  if (!event) throw new Error('Отсутствует история адреса ENS');
  const [tx,block]=await Promise.all([rpc.getTransaction({hash:event.transactionHash}),rpc.getBlock({blockHash:event.blockHash})]);
  if (tx.blockHash!==event.blockHash) throw new Error('Транзакция и лог из разных блоков');
  return {name:normalized,address,preference,tokenMatches:preference===hederaTestnetAsset(tokenEvmAddress),
    changeAuthor:classifyAuthor(tx,resolver,owner,agent),secondsSinceChange:Number(tip.timestamp-block.timestamp),
    hash:tx.hash,blockNumber:block.number.toString(),observedAt:Number(tip.timestamp)};
}
