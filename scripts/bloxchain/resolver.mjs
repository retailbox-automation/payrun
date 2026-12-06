// Create the isolated ENSv2 resolver gov.payrun.eth whose only admin is the governed account.
//   node scripts/bloxchain/resolver.mjs                  checks and gas estimate only
//   node scripts/bloxchain/resolver.mjs --write-sepolia  deploys the PermissionedResolver proxy and registers the name
// Env: SEPOLIA_OWNER_PRIVATE_KEY (owner of payrun.eth on Sepolia), SEPOLIA_AGENT_DESIGN_PRIVATE_KEY (agent).
// After this, neither the owner key nor the agent key holds an admin role on the resolver; only the
// governed account can grant setter roles there. Existing payee resolvers are not touched.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {encodeFunctionData,parseAbi,isAddressEqual,zeroAddress} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {rpc,factory,ethRegistry,userRegistry,permissioned,ur,read,send} from '../../spike/ens-v2.mjs';
const account = '0xd328a57225c2132B36cF3764C33858345b3A4a4a';
const admin = 1n << 128n;
const label = 'gov';
assert.equal(await rpc.getChainId(),11155111);
const owner=privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
const agent=privateKeyToAccount(process.env.SEPOLIA_AGENT_DESIGN_PRIVATE_KEY);
const broadcaster='0x89DDC1d5fEF4405E1BF91a4cAc610970e71E07FF';
const recovery='0x981C51AF2139557135a953514f7212C8fAFE8B32';
assert.equal(new Set([owner.address,agent.address,broadcaster,recovery,account].map(a=>a.toLowerCase())).size,5);
const proofAbi=parseAbi(['function owner() view returns(address)','function getTimeLockPeriodSec() view returns(uint256)']);
assert(isAddressEqual(owner.address,await rpc.readContract({address:account,abi:proofAbi,functionName:'owner'})));
assert.equal(await rpc.readContract({address:account,abi:proofAbi,functionName:'getTimeLockPeriodSec',account:owner.address}),86400n);
const registry={...userRegistry,address:await read(ethRegistry,'getSubregistry',['payrun'])};
assert(isAddressEqual(registry.address,'0x3b79519e8e070c0bd83cfff187702f1ac6080a4f'));
const registryRead={...registry,abi:parseAbi(['function getResolver(string) view returns(address)'])};
assert.equal(await read(registryRead,'getResolver',[label]),zeroAddress,'gov already exists');
const salt=BigInt('0x'+randomBytes(16).toString('hex'));
const expected=await read(factory,'predictProxyAddress',[owner.address,salt]);
assert(!(await rpc.getCode({address:expected})));
const init=encodeFunctionData({abi:permissioned.abi,functionName:'initialize',args:[[{account,roleBitmap:admin}],[]]});
const create={to:factory.address,data:encodeFunctionData({abi:factory.abi,functionName:'deployProxy',args:[permissioned.address,salt,init]})};
const expires=(await rpc.getBlock()).timestamp+86400n*180n;
const registration={to:registry.address,data:encodeFunctionData({abi:registry.abi,functionName:'register',args:[label,owner.address,zeroAddress,expected,0n,expires]})};
console.log(JSON.stringify({name:`${label}.payrun.eth`,resolver:expected,owner:owner.address,agent:agent.address,broadcaster,admin:String(admin),gas:String(await rpc.estimateGas({...create,account:owner}))}));
if(process.argv[2]!=='--write-sepolia') process.exit(0);
await send(owner,'blox-isolated-resolver',create);
const access={address:expected,abi:parseAbi(['function roles(uint256,address) view returns(uint256)'])};
assert.equal(await read(access,'roles',[0n,account]),admin);
assert.equal(await read(access,'roles',[0n,owner.address]),0n);
assert.equal(await read(access,'roles',[0n,agent.address]),0n);
await send(owner,'blox-isolated-name',registration);
assert(isAddressEqual(await read(registryRead,'getResolver',[label]),expected));
assert(isAddressEqual(await rpc.getEnsResolver({name:`${label}.payrun.eth`,universalResolverAddress:ur.address}),expected));
if((await rpc.getBalance({address:broadcaster}))<10000000000000n) await send(owner,'blox-fund-test-broadcaster',{to:broadcaster,value:100000000000000n});
console.log(JSON.stringify({ready:true,resolver:expected}));
