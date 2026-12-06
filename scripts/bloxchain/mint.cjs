// Mint a governed Bloxchain BasicAccount on Sepolia through the official BasicFactory.
//   node scripts/bloxchain/mint.cjs --read-only  [estimateRpc] [sendRpc]   checks and gas estimate only
//   node scripts/bloxchain/mint.cjs --write-sepolia [estimateRpc] [sendRpc] sends cloneBlox
// Env: SEPOLIA_OWNER_PRIVATE_KEY (owner, pays gas), BLOX_SEPOLIA_BROADCASTER_PRIVATE_KEY,
//      BLOX_SEPOLIA_RECOVERY_PRIVATE_KEY, SEPOLIA_AGENT_DESIGN_PRIVATE_KEY (agent; must differ from the others).
// Factory, template and gas ceiling come from @bloxchain/contracts official-deployed-addresses.json.
// The demo account was minted with an estimate from the Tenderly gateway and a broadcast through
// PublicNode, after checking chain ID and nonce on both:
//   mint.cjs --write-sepolia https://sepolia.gateway.tenderly.co https://ethereum-sepolia-rpc.publicnode.com
// The fee cap is 0.001 ETH and the gate below refuses mainnet, a changed template and shared keys.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

function gate({chainId, official, distinct, gas, blockLimit, maxGas, maxFee, balance, feeCap}) {
  assert.equal(chainId, 11155111, 'Sepolia only');
  assert.equal(official, true, 'official template mismatch');
  assert.equal(distinct, 4, 'roles must be separate');
  assert(gas > 0n && gas <= maxGas && maxGas <= blockLimit, 'unsafe gas envelope');
  assert(maxFee > 0n && gas * maxFee <= balance && gas * maxFee <= feeCap, 'fee exceeds cap or balance');
}
module.exports = { gate };

async function main() {
  const { createPublicClient, createWalletClient, http, parseAbi, parseEventLogs, parseEther, isAddressEqual } = require('viem');
  const { sepolia } = require('viem/chains');
  const { privateKeyToAccount } = require('viem/accounts');
  const [mode, endpoint = 'https://ethereum-sepolia-rpc.publicnode.com', sendEndpoint = endpoint] = process.argv.slice(2);
  assert(['--read-only','--write-sepolia'].includes(mode));
  const trusted = ['https://ethereum-sepolia-rpc.publicnode.com','https://rpc.sepolia.org','https://sepolia.drpc.org','https://sepolia.gateway.tenderly.co'];
  assert(trusted.includes(endpoint) && trusted.includes(sendEndpoint));
  const transport = http(endpoint,{timeout:12000,retryCount:0});
  const reader = createPublicClient({chain:sepolia, transport});
  const [owner, broadcaster, recovery, agent] = ['SEPOLIA_OWNER_PRIVATE_KEY','BLOX_SEPOLIA_BROADCASTER_PRIVATE_KEY','BLOX_SEPOLIA_RECOVERY_PRIVATE_KEY','SEPOLIA_AGENT_DESIGN_PRIVATE_KEY'].map(k => privateKeyToAccount(process.env[k]));
  const catalog = JSON.parse(readFileSync(require.resolve('@bloxchain/contracts/official-deployed-addresses.json')));
  const factory = catalog.catalog.contracts.BasicFactory.address, impl = catalog.catalog.contracts.BasicAccount.address;
  const maxGas = BigInt(catalog.networks.sepolia.gas.BasicFactory.sendWithGasLimit);
  const abi = parseAbi(['function implementation() view returns(address)', 'function isClone(address) view returns(bool)', 'function cloneBlox(address initialOwner,address broadcaster,address recovery,uint256 timeLockPeriodSec) returns (address)', 'event BloxCloned(address indexed original,address indexed clone,address indexed initialOwner)']);
  const chainId = await reader.getChainId();
  assert.equal(chainId,11155111);
  const [linked, code, block, fees, balance, sequence] = await Promise.all([reader.readContract({address:factory,abi,functionName:'implementation'}), reader.getCode({address:impl}), reader.getBlock(), reader.estimateFeesPerGas(), reader.getBalance({address:owner.address}), Promise.all(['latest','pending'].map(blockTag=>reader.getTransactionCount({address:owner.address,blockTag})))]);
  assert.equal(sequence[0],sequence[1], 'owner has a pending transaction');
  const request = {account:owner,address:factory,abi,functionName:'cloneBlox',args:[owner.address,broadcaster.address,recovery.address,86400n]};
  const estimate = await reader.estimateContractGas(request);
  const gas = (estimate * 115n + 99n)/100n;
  gate({chainId, official: catalog.networks.sepolia.status==='official' && catalog.catalog.id===catalog.networks.sepolia.catalog && Boolean(code && code!=='0x') && isAddressEqual(linked,impl), distinct:new Set([owner,broadcaster,recovery,agent].map(a=>a.address.toLowerCase())).size,gas,blockLimit:block.gasLimit,maxGas,maxFee:fees.maxFeePerGas,balance,feeCap:parseEther('0.001')});
  console.log({endpoint,chainId,template:linked,factory,owner:owner.address,broadcaster:broadcaster.address,recovery:recovery.address,agent:agent.address,block:String(block.number),estimate:String(estimate),gas:String(gas),maxFee:String(fees.maxFeePerGas),balance:String(balance),nonce:sequence[0]});
  if(mode!=='--write-sepolia') return;
  const relay = http(sendEndpoint,{timeout:12000,retryCount:0});
  const relayRead = createPublicClient({chain:sepolia,transport:relay});
  assert.equal(await relayRead.getChainId(),11155111);
  assert.equal(await relayRead.getTransactionCount({address:owner.address,blockTag:'pending'}),sequence[0]);
  const wallet = createWalletClient({account:owner,chain:sepolia,transport:relay});
  const hash = await wallet.writeContract({...request,gas,...fees,nonce:sequence[0]});
  console.log(JSON.stringify({hash}));
  const receipt = await reader.waitForTransactionReceipt({hash,timeout:85000,confirmations:1});
  assert.equal(receipt.status,'success');
  const logs = parseEventLogs({abi,eventName:'BloxCloned',logs:receipt.logs.filter(l=>isAddressEqual(l.address,factory))});
  assert.equal(logs.length,1);
  const {clone,original,initialOwner}=logs[0].args;
  assert(isAddressEqual(original,impl) && isAddressEqual(initialOwner,owner.address));
  assert.equal(await reader.readContract({address:factory,abi,functionName:'isClone',args:[clone],blockNumber:receipt.blockNumber}),true);
  console.log(JSON.stringify({clone, hash, block:String(receipt.blockNumber)}));
}
if (require.main === module) main().catch(e=>{console.error(e.name,e.shortMessage??String(e.message).split('\n')[0]);process.exitCode=1;});
