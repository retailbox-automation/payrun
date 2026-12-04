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
    if (validAmount(required) && tokenMatches === false && ['owner','agent'].includes(changeAuthor)) {
      return output('BLOCK','The payee asks to be paid in an asset this treasury does not hold (ENSIP-31 payment-preference)');
    }
    if (!validAmount(required) || tokenMatches !== true || !['owner','agent'].includes(changeAuthor)
      || ![secondsSinceChange,accountAgeSeconds,priorTransfers].every(age)) {
      return output('BLOCK','No verified payout route, account history or supported asset');
    }
    if (!dispositions.has(model?.disposition) || typeof model?.reason !== 'string' || !model.reason.trim() || model.reason.length > 500) {
      return output('BLOCK','The model did not return a valid decision');
    }
    if (required + reserved > fundingCap) return output('BLOCK','Over the remaining mandate: the network would reject it, so it is never scheduled');
    if (model.disposition === 'BLOCK') return output('BLOCK',model.reason);
    reserved += required;
    const newRecipient = accountAgeSeconds < freshSeconds || priorTransfers === 0;
    if (changeAuthor === 'agent' && secondsSinceChange < freshSeconds && newRecipient) {
      return output('HOLD','Payout address was just changed by the payee agent key to an account with no history: needs the owner signature');
    }
    if (required >= approvalThreshold) return output('HOLD','Amount is at or above the owner-approval threshold: needs the owner signature');
    if (model.disposition === 'PAY') swapUnits += required;
    return output(model.disposition,model.reason);
  });
  return {rows,swapUnits,reserved};
}
