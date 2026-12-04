const allowed=new Set(['PAY','HOLD','BLOCK']);

export async function executePlan(plan,{revalidate,swap,schedule,audit}) {
  if (!Array.isArray(plan?.rows) || !plan.rows.length || plan.rows.length>10) throw new Error('Некорректный пакет');
  const ids=new Set();
  let pay=0n,reserved=0n;
  for (const row of plan.rows) {
    if (!allowed.has(row.disposition) || typeof row.id!=='string' || !row.id.trim() || ids.has(row.id)) throw new Error('Неоднозначная строка пакета');
    ids.add(row.id);
    if (row.disposition==='BLOCK') continue;
    if (typeof row.required!=='bigint' || row.required<=0n || !/^0\.0\.\d+$/.test(row.evidence?.accountId??'') || !row.evidence?.ensHash) {
      throw new Error('Неподтверждённая выплата');
    }
    if (row.disposition==='PAY') pay+=row.required;
    reserved+=row.required;
  }
  if (pay!==plan.swapUnits || reserved!==plan.reserved) throw new Error('Итоговая сумма не совпадает со строками');
  for (const row of plan.rows) {
    if (row.disposition!=='BLOCK' && await revalidate(row)!==true) throw new Error(`Снимок ENS устарел для ${row.id}`);
  }
  const trade=pay>0n ? await swap(pay) : null;
  if (trade && (typeof trade.received!=='bigint' || trade.received<pay)) throw new Error('После обмена недостаточно тестового актива');
  const results=[];
  for (const row of plan.rows) {
    let payout=null;
    if (row.disposition==='PAY') payout=await schedule(row,'allowance');
    if (row.disposition==='HOLD') payout=await schedule(row,'owner');
    const execution={...row,payout,trade:row.disposition==='PAY'?trade:null};
    results.push({...execution,audit:await audit(execution)??null});
  }
  return results;
}
