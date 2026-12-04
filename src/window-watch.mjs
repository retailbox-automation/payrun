// The cancel window is not decoration: while a PAY waits for its expiry, the treasury agent keeps
// re-reading the payee's ENS route. If the route changes inside the window, it deletes the scheduled
// payout before the network can execute it, and writes why to the audit log.
export async function watchWindow(executed,{check,cancel,audit,now=()=>Date.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),intervalMs=10_000,marginMs=8_000}) {
  const open=executed.filter(r=>r.disposition==='PAY' && r.payout?.scheduleId && r.payout?.expiry);
  const deadline=row=>Number(String(row.payout.expiry).split('.')[0])*1000-marginMs;
  const actions=[];
  while (open.length) {
    for (const row of [...open]) {
      if (now()>=deadline(row)) { open.splice(open.indexOf(row),1); continue; }
      let same;
      try { same=await check(row); } catch { same=null; }
      if (same===false) {
        const done=await cancel(row.payout.scheduleId);
        const note=await audit({...row,disposition:'CANCELLED',reason:'Payout route changed in ENS while the payment waited in its cancel window',event:'route-changed-in-window'});
        actions.push({type:'cancel',scheduleId:row.payout.scheduleId,txId:done.txId,reason:'route-changed-in-window',audit:note??null});
        open.splice(open.indexOf(row),1);
      }
    }
    if (open.length) await sleep(intervalMs);
  }
  return actions;
}
