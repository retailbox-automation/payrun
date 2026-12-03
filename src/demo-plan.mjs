import {observeName} from './ens-evidence.mjs';
import {observeAccount,suggestPayout} from './treasury-model.mjs';
import {prepareRun} from './run-plan.mjs';

// Локальная демо-конфигурация содержит только публичные адреса тестовых сетей.
const design={name:'design.payrun.eth',resolver:'0xeCA0A2a4120F149c6Cc9b770cc39f0E8169df7aa',owner:'0xa10162AaB281754bb7017248cb6209CF69e1FCA6',agent:'0x9502fe1EDD3E9E5047DB2e846189e2FcBe39E644',firstBlock:12264738n};
const token='0x0000000000000000000000000000000000001549';
const invoices=[{id:'demo-design-01',name:design.name,required:50_000n}];
const plan=await prepareRun(invoices,{fundingCap:500_000n,approvalThreshold:200_000n,freshSeconds:900},{
  ens:invoice=>observeName({...design,name:invoice.name},token),
  account:observeAccount,
  model:features=>suggestPayout(features,process.env.GROQ_API_KEY_PERSONAL),
});
console.log(JSON.stringify(plan,(_,v)=>typeof v==='bigint'?String(v):v,2));
if (plan.rows.some(row=>row.sourceFailure)) process.exitCode=1;
