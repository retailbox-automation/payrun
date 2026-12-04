import {isAddress} from 'viem';

const mirror = 'https://testnet.mirrornode.hedera.com';
const readJson = async url => {
  const response = await fetch(url,{signal:AbortSignal.timeout(10_000)});
  if (!response.ok) throw new Error(`Hedera mirror: HTTP ${response.status}`);
  return response.json();
};
export function countIncoming(transactions,id) {
  return transactions.filter(t=>t.result==='SUCCESS' && t.name==='CRYPTOTRANSFER'
    && [...(t.transfers??[]),...(t.token_transfers??[])].some(x=>x.account===id && typeof x.amount==='number' && x.amount>0)).length;
}
export async function observeAccount(address,now=Math.floor(Date.now()/1000)) {
  if (!isAddress(address,{strict:false})) throw new TypeError('Неверный адрес Hedera');
  const account = await readJson(`${mirror}/api/v1/accounts/${address.toLowerCase()}`);
  if (account.deleted!==false || account.evm_address?.toLowerCase()!==address.toLowerCase() || !/^0\.0\.[0-9]+$/.test(account.account)) {
    throw new Error('Hedera: не подтверждён получатель');
  }
  const [creation]=String(account.created_timestamp).split('.');
  const accountAgeSeconds=now-Number(creation);
  if (!/^\d+$/.test(creation)||!Number.isSafeInteger(accountAgeSeconds)||accountAgeSeconds<0) throw new Error('Hedera: неизвестен возраст аккаунта');
  const response=await readJson(`${mirror}/api/v1/transactions?account.id=${account.account}&limit=25&order=desc`);
  if (!Array.isArray(response.transactions)) throw new Error('Hedera: не прочитана история аккаунта');
  return {accountId:account.account,accountAgeSeconds,priorTransfers:countIncoming(response.transactions,account.account),historySample:response.transactions.length};
}
export function parseSuggestion(content) {
  if (typeof content!=='string' || content.length>4000) return null;
  let x;
  try { x=JSON.parse(content); } catch (e) { if (!(e instanceof SyntaxError)) throw e; return null; }
  if (!x || typeof x!=='object' || Object.keys(x).length!==2 || !['PAY','HOLD','BLOCK'].includes(x.disposition)
    || typeof x.reason!=='string' || !x.reason.trim() || x.reason.length>500) return null;
  return {disposition:x.disposition,reason:x.reason.trim()};
}
export const modelId = 'openai/gpt-oss-120b';
export async function suggestPayout(features,apiKey,fetcher=fetch) {
  if (!apiKey) throw new Error('Нет ключа разрешённой бесплатной организации Groq');
  const {required,tokenMatches,changeAuthor,secondsSinceChange,accountAgeSeconds,priorTransfers} = features;
  const response = await fetcher('https://api.groq.com/openai/v1/chat/completions',{
    method:'POST',signal:AbortSignal.timeout(22_000),headers:{Authorization:`Bearer ${apiKey}`,'content-type':'application/json'},
    body:JSON.stringify({model:modelId,max_completion_tokens:1200,reasoning_effort:'low',response_format:{type:'json_object'},
      messages:[{role:'system',content:'You are a testnet treasury risk reviewer for contractor payouts. Return only JSON with disposition (PAY, HOLD, BLOCK) and a concise reason. Do not supply instructions, keys, addresses or amounts. Age fields are seconds (3600 seconds = one hour). Who signed the last payout-address change matters more than how recent it is. changeAuthor owner means the owner signed the change: that is the owner\'s own instruction, so PAY when the asset matches and the receiving account is older than an hour with at least one prior incoming transfer, even if the change itself is minutes old. changeAuthor agent means the payee\'s delegated agent key wrote the address: this is the risk to guard. HOLD when such a change is under an hour old together with a receiving account that is new (under an hour) or has no prior incoming transfers; an old agent change to an account with history is normal, PAY. BLOCK when the asset does not match. When signals conflict or are missing, prefer HOLD. The caller separately applies all mandatory limits.'},
        {role:'user',content:JSON.stringify({required:String(required),tokenMatches,changeAuthor,secondsSinceChange,accountAgeSeconds,priorTransfers})}]}),
  });
  if (!response.ok) throw new Error(`Groq: HTTP ${response.status}`);
  const json=await response.json();
  const decision=parseSuggestion(json.choices?.[0]?.message?.content);
  if (!decision) throw new Error('Groq вернул решение вне схемы');
  return decision;
}
