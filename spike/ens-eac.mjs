import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encodeFunctionData, decodeFunctionResult, getAddress, isAddressEqual, parseEventLogs, toHex, zeroAddress } from 'viem';
import { namehash, packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { assertSepolia } from './sepolia.mjs';
import { hederaTestnetAsset, hederaTestnetCoinType } from './payment-record.mjs';
import { rpc, factory, ethRegistry, userRegistry, permissioned, ur, read, send } from './ens-v2.mjs';

const address = '0xe6838351700f73db143dfa6bb66b14200907b9d5';
// Образец только для спайка: окончательный токен выбирается после H7.
const preference = hederaTestnetAsset('0x0000000000000000000000000000000000001549');
const key = 'payment-preference';
const encode = (c, functionName, args) => encodeFunctionData({ abi:c.abi, functionName, args });
const print = value => console.log(JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v));

async function main() {
  assert.equal(process.argv[2], '--write-sepolia');
  assertSepolia(await rpc.getChainId());
  const owner = privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
  const agent = privateKeyToAccount(process.env.SEPOLIA_AGENT_DESIGN_PRIVATE_KEY);
  assert.equal(owner.address.toLowerCase(), '0xa10162aab281754bb7017248cb6209cf69e1fca6');
  assert.equal(agent.address.toLowerCase(), '0x9502fe1edd3e9e5047db2e846189e2fcbe39e644');
  const parent = 'payrun';
  const name = `design.${parent}.eth`;
  const wireName = toHex(packetToBytes(name));
  const registry = { ...userRegistry, address:await read(ethRegistry,'getSubregistry',[parent]) };
  assert.equal(registry.address.toLowerCase(), '0x3b79519e8e070c0bd83cfff187702f1ac6080a4f');
  const write = (c, functionName, args, step, account = owner) =>
    send(account, step, { to:c.address, data:encode(c,functionName,args) });
  const salt = BigInt(toHex(randomBytes(16)));
  const resolver = { ...permissioned, address:await read(factory,'predictProxyAddress',[owner.address,salt]) };
  const root = 1n | (1n << 4n) | (1n << 24n);
  const protectedText = [wireName,'email',''];
  const init = encode(resolver,'initialize',[[{account:owner.address,roleBitmap:root | (root << 128n)}], []]);
  await write(factory,'deployProxy',[permissioned.address,salt,init],'E4-deploy');
  const expiry = (await rpc.getBlock()).timestamp + 180n * 86400n;
  await write(registry,'register',['design',owner.address,zeroAddress,resolver.address,0n,expiry],'E5-register');
  const found = await rpc.getEnsResolver({ name, universalResolverAddress:ur.address });
  assert.ok(found && isAddressEqual(found,resolver.address));
  print({step:'E5-verified',name,resolver:resolver.address,agent:agent.address});
  const setters = [
    ['setData',[wireName,key,preference]],
    ['setAddress',[wireName,hederaTestnetCoinType,address]],
  ];
  const roles = [];
  for (const [method,args] of setters) {
    const payload = encode(resolver,method,args);
    const [,resource,role] = await read(resolver,'decodeSetter',[payload]);
    roles.push([resource,role]);
    assert.equal(await read(resolver,'hasRoles',[resource,role,agent.address]),false);
    await write(resolver,'grantSetterRoles',[payload,agent.address],`E6-grant-${method}`);
    assert.equal(await read(resolver,'hasRoles',[resource,role,agent.address]),true);
  }
  for (const [method,args] of setters) {
    const receipt = await write(resolver,method,args,`E7-write-${method}`,agent);
    const tx = await rpc.getTransaction({hash:receipt.transactionHash});
    const eventName = method === 'setData' ? 'DataUpdated' : 'AddressUpdated';
    const events = parseEventLogs({abi:resolver.abi,logs:receipt.logs,eventName});
    assert.ok(isAddressEqual(tx.from,agent.address));
    assert.equal(events.length,1);
    const {timestamp} = await rpc.getBlock({blockNumber:receipt.blockNumber});
    print({step:'E11-event',hash:tx.hash,from:tx.from,event:eventName,record:events[0].args,timestamp});
  }
  const forbidden = async (functionName,args,step) => {
    await assert.rejects(rpc.simulateContract({...resolver,functionName,args,account:agent.address}), error => {
      const data = error.cause?.data;
      if (data?.errorName !== 'EACUnauthorizedAccountRoles' || !isAddressEqual(data.args[2],agent.address)) return false;
      print({step,functionName,error:data.errorName,revert:error.cause.raw,agent:agent.address,block:null});
      return true;
    });
  };
  await rpc.simulateContract({...resolver,functionName:'setText',args:protectedText,account:owner.address});
  await forbidden('setText',protectedText,'E8-other-key');
  const [resource,role] = roles[0];
  await write(resolver,'revokeRoles',[resource,role,agent.address],'E9-revoke');
  assert.equal(await read(resolver,'hasRoles',[resource,role,agent.address]),false);
  await forbidden(...setters[0],'E9-revoked');
  await rpc.simulateContract({...resolver,functionName:setters[1][0],args:setters[1][1],account:agent.address});
  await write(resolver,'grantSetterRoles',[encode(resolver,...setters[0]),agent.address],'E9-restore');
  assert.equal(await read(resolver,'hasRoles',[resource,role,agent.address]),true);
  const universalRead = async (method,args) => {
    const [data,resolvedBy] = await read(ur,'resolve',[wireName,encode(resolver,method,args)]);
    assert.ok(isAddressEqual(resolvedBy,resolver.address));
    return decodeFunctionResult({abi:resolver.abi,functionName:method,data});
  };
  const node = namehash(name);
  assert.equal(await universalRead('data',[node,key]),preference);
  assert.equal(await universalRead('addr',[node,hederaTestnetCoinType]),address);
  assert.equal((await rpc.getEnsAddress({ name, coinType:hederaTestnetCoinType, universalResolverAddress:ur.address }))?.toLowerCase(),getAddress(address).toLowerCase());
  print({step:'E10-verified',name,resolver:resolver.address,preference,address,block:await rpc.getBlockNumber()});
}
main().catch(error => {
  console.error(error.name, error.cause?.data?.errorName ?? error.shortMessage ?? String(error.message).split('\n')[0]);
  process.exitCode = 1;
});
