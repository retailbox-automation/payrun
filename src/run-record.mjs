// Public run record (docs/RUN-RECORD.md, schema payrun.run/1). Only testnet identifiers — never keys.
export const mirrorTxId = id => {
  if (id==null) return null;
  const m=/^(0\.0\.\d+)@(\d+)\.(\d+)/.exec(String(id));
  if (!m) throw new Error(`Неизвестный формат ID транзакции: ${id}`);
  return `${m[1]}-${m[2]}-${m[3].padStart(9,'0')}`;
};
const iso = seconds => seconds==null ? null : new Date(seconds*1000).toISOString().replace(/\.\d{3}Z$/,'Z');
const str = v => v==null ? null : String(v);

export function buildRunRecord({runId,startedAt,finishedAt,limits,config,observed,plan,executed,actions=[],hedera}) {
  const byName=new Map(config.payees.map(p=>[p.name,p]));
  const payees=[...new Set(plan.rows.map(r=>r.name))].map(name=>{
    const c=byName.get(name), o=observed.get(name)??null, row=plan.rows.find(r=>r.name===name);
    return {name,resolver:c?.resolver??null,owner:config.owner,agent:c?.agent??null,address:o?.address??null,accountId:row.evidence?.accountId??null,
      preference:o?.preference??null,tokenMatches:o?.tokenMatches??null,changeAuthor:o?.changeAuthor??null,changeTx:o?.hash??null,
      changeBlockTime:o?iso(o.observedAt-o.secondsSinceChange):null,secondsSinceChange:o?.secondsSinceChange??null,
      accountAgeSeconds:row.evidence?.accountAgeSeconds??null,priorTransfers:row.evidence?.priorTransfers??null};
  });
  const done=new Map((executed??[]).map(r=>[r.id,r]));
  const trade=(executed??[]).find(r=>r.trade)?.trade??null;
  return {schema:'payrun.run/1',runId,startedAt,finishedAt,
    ens:{chainId:11155111,rpc:'https://ethereum-sepolia-rpc.publicnode.com',universalResolver:'0xeeeeeeee14d718c2b47d9923deab1335e144eeee',parent:config.parent},
    hedera,limits:{fundingCap:str(limits.fundingCap),approvalThreshold:str(limits.approvalThreshold),freshSeconds:limits.freshSeconds},
    payees,
    rows:plan.rows.map(r=>{const e=done.get(r.id);return {id:r.id,name:r.name,required:str(r.required),modelDecision:r.modelDecision??null,
      disposition:r.disposition,reason:r.reason,sourceFailure:r.sourceFailure??null,
      payout:e?.payout?{mode:e.payout.mode,scheduleId:e.payout.scheduleId,txId:mirrorTxId(e.payout.txId),scheduledTxId:mirrorTxId(e.payout.scheduledTxId),expiry:e.payout.expiry}:null,
      audit:e?.audit?{topic:e.audit.topic,sequence:e.audit.sequence,consensusTimestamp:null}:null};}),
    swap:trade?{units:str(trade.received),txId:mirrorTxId(trade.txId),maxInputTinybar:str(trade.maxInputTinybar),fundingTx:mirrorTxId(trade.fundingTx)}:null,
    actions:actions.map(a=>({...a,txId:a.txId?mirrorTxId(a.txId):null})),
  };
}
