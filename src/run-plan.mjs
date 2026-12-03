import {planRun} from './payout-policy.mjs';

export async function prepareRun(invoices,limits,{ens,account,model}) {
  if (!Array.isArray(invoices) || invoices.length===0 || invoices.length>10) throw new RangeError('Пакет: от 1 до 10 счетов');
  const ids=new Set(invoices.map(x=>x.id));
  if (ids.size!==invoices.length) throw new Error('Повтор ID счёта');
  const facts=[], decisions=[], sources=[];
  for (const invoice of invoices) {
    let source='ens',shift=null,recipient=null;
    try {
      shift=await ens(invoice);
      source='hedera';
      recipient=await account(shift.address);
      const features={required:invoice.required,tokenMatches:shift.tokenMatches,changeAuthor:shift.changeAuthor,
        secondsSinceChange:shift.secondsSinceChange,accountAgeSeconds:recipient.accountAgeSeconds,priorTransfers:recipient.priorTransfers};
      source='model';
      const proposal=await model(features);
      facts.push({id:invoice.id,...features});
      decisions.push(proposal);
      sources.push({sourceFailure:null});
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      facts.push({id:invoice.id,required:invoice.required,tokenMatches:false});
      decisions.push(null);
      sources.push({sourceFailure:source});
    }
    sources.at(-1).evidence={ensHash:shift?.hash??null,address:shift?.address??null,accountId:recipient?.accountId??null,
      changeAuthor:shift?.changeAuthor??null,secondsSinceChange:shift?.secondsSinceChange??null,accountAgeSeconds:recipient?.accountAgeSeconds??null,
      priorTransfers:recipient?.priorTransfers??null};
  }
  const plan=planRun(facts,decisions,limits);
  return {...plan,rows:plan.rows.map((row,i)=>({...row,name:invoices[i].name,modelDecision:decisions[i]?.disposition??null,...sources[i]}))};
}
