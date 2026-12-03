import {observeName} from './ens-evidence.mjs';
import {observeAccount,suggestPayout} from './treasury-model.mjs';
import {prepareRun} from './run-plan.mjs';
import {executePlan} from './execute-plan.mjs';
import {makeHederaActions} from './hedera-actions.mjs';
import {randomUUID} from 'node:crypto';

// Локальная демо-конфигурация содержит только публичные адреса тестовых сетей.
const design={name:'design.payrun.eth',resolver:'0xeCA0A2a4120F149c6Cc9b770cc39f0E8169df7aa',owner:'0xa10162AaB281754bb7017248cb6209CF69e1FCA6',agent:'0x9502fe1EDD3E9E5047DB2e846189e2FcBe39E644',firstBlock:12264738n};
const token='0x0000000000000000000000000000000000001549';
const writing=process.argv[2]==='--execute-hedera-testnet';
const invoices=[{id:writing?`demo-${randomUUID().slice(0,12)}`:'demo-design-01',name:design.name,required:50_000n}];
const plan=await prepareRun(invoices,{fundingCap:500_000n,approvalThreshold:200_000n,freshSeconds:900},{
  ens:invoice=>observeName({...design,name:invoice.name},token),
  account:observeAccount,
  model:features=>suggestPayout(features,process.env.GROQ_API_KEY_PERSONAL),
});
const print=x=>console.log(JSON.stringify(x,(_,v)=>typeof v==='bigint'?String(v):v));
print({step:'plan',plan});
if (plan.rows.some(row=>row.sourceFailure)) process.exitCode=1;
else if (writing) {
  let adapters;
  try {
    adapters=await makeHederaActions({testnetConfirmed:true,treasurySecret:process.env.HEDERA_TESTNET_AGENT_TREASURY_ECDSA_PRIVATE_KEY,
      topic:'0.0.11717624',onTx:print,revalidate:async row=>{
        const latest=await observeName({...design,name:row.name},token);
        const destination=await observeAccount(latest.address);
        return latest.tokenMatches && latest.hash===row.evidence.ensHash && destination.accountId===row.evidence.accountId;
      }});
    print({step:'executed-plan',rows:await executePlan(plan,adapters)});
  } catch (error) {
    console.error(error.name,error.status?.toString()??error.shortMessage??String(error.message).split('\n')[0]);
    process.exitCode=1;
  } finally { adapters?.close(); }
}
