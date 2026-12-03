const age = n => Number.isSafeInteger(n) && n >= 0;
const validAmount = n => typeof n === 'bigint' && n > 0n;
const dispositions = new Set(['PAY','HOLD','BLOCK']);

export function planRun(invoices,suggestions,{fundingCap,approvalThreshold,freshSeconds}) {
  if (!validAmount(fundingCap) || !validAmount(approvalThreshold) || !age(freshSeconds) || freshSeconds === 0) {
    throw new RangeError('Недопустимые пределы мандата');
  }
  if (!Array.isArray(invoices) || !Array.isArray(suggestions) || invoices.length !== suggestions.length) {
    throw new TypeError('Ожидается одно решение на каждую строку');
  }
  const seen = new Set();
  let reserved = 0n;
  let swapUnits = 0n;
  const rows = invoices.map((item,i) => {
    if (typeof item.id !== 'string' || !item.id.trim()) throw new TypeError('Не задан ID счёта');
    if (seen.has(item.id)) throw new TypeError('Повтор ID счёта');
    seen.add(item.id);
    const model = suggestions[i];
    const {id,required,tokenMatches,changeAuthor,secondsSinceChange,accountAgeSeconds,priorTransfers} = item;
    const output = (disposition,reason) => ({id,required,disposition,reason});
    if (!validAmount(required) || tokenMatches !== true || !['owner','agent'].includes(changeAuthor)
      || ![secondsSinceChange,accountAgeSeconds,priorTransfers].every(age)) {
      return output('BLOCK','Нет подтверждённых реквизитов, истории или поддерживаемого актива');
    }
    if (!dispositions.has(model?.disposition) || typeof model?.reason !== 'string' || !model.reason.trim() || model.reason.length > 500) {
      return output('BLOCK','Модель не вернула допустимое решение');
    }
    if (required + reserved > fundingCap) return output('BLOCK','Счёт превышает остаток общего мандата');
    if (model.disposition === 'BLOCK') return output('BLOCK',model.reason);
    reserved += required;
    const newRecipient = accountAgeSeconds < freshSeconds || priorTransfers === 0;
    if (changeAuthor === 'agent' && secondsSinceChange < freshSeconds && newRecipient) {
      return output('HOLD','Свежая правка агентом и у получателя нет достаточной истории: нужна подпись владельца');
    }
    if (required >= approvalThreshold) return output('HOLD','Сумма требует подписи владельца');
    if (model.disposition === 'PAY') swapUnits += required;
    return output(model.disposition,model.reason);
  });
  return {rows,swapUnits,reserved};
}
