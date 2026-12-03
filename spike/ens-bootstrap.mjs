import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encodeFunctionData, parseAbi, toHex, zeroAddress, zeroHash } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { assertSepolia } from './sepolia.mjs';
import { rpc, registrar, token, factory, ethRegistry, userRegistry, permissioned, ur, read, send } from './ens-v2.mjs';

async function main() {
  assertSepolia(await rpc.getChainId());
  const code = await Promise.all([registrar, token, factory, ethRegistry, userRegistry, permissioned, ur].map(async ({address}) => {
    const bytes = await rpc.getCode({ address });
    assert.ok(bytes && bytes !== '0x');
    return [address, (bytes.length - 2) / 2];
  }));
  const control = await rpc.getEnsAddress({ name: 'ur.integration-tests.eth', universalResolverAddress: ur.address });
  assert.equal(control, '0x2222222222222222222222222222222222222222');
  console.log(JSON.stringify({step:'E1', block:String(await rpc.getBlockNumber()), code, control}));
  if (process.argv[2] !== '--write-sepolia') return;
  const owner = privateKeyToAccount(process.env.SEPOLIA_OWNER_PRIVATE_KEY);
  const agent = privateKeyToAccount(process.env.SEPOLIA_AGENT_DESIGN_PRIVATE_KEY);
  assert.equal(owner.address.toLowerCase(), '0xa10162aab281754bb7017248cb6209cf69e1fca6');
  assert.notEqual(owner.address, agent.address);
  const label = process.env.SEPOLIA_PARENT_LABEL ?? 'payrun';
  assert.match(label, /^payrun[a-z0-9]{0,24}$/);
  const available = await read(registrar, 'isAvailable', [label]);
  if (!available) {
    const subregistry = await read(ethRegistry, 'getSubregistry', [label]);
    assert.equal(subregistry.toLowerCase(), process.env.SEPOLIA_EXISTING_SUBREGISTRY?.toLowerCase(), 'Нет совпадения с нашим подреестром');
    return finish(owner, agent, { ...userRegistry, address: subregistry }, label);
  }
  const duration = 365n * 86400n;
  const [base, premium] = await read(registrar, 'getRegisterPrice', [label, duration, token.address]);
  const minAge = await read(registrar, 'MIN_COMMITMENT_AGE');
  assert.ok(premium === 0n && base > 0n && base < 10_000_000n && minAge <= 120n);
  const write = (c, functionName, args, step, account = owner) =>
    send(account, step, { to: c.address, data: encodeFunctionData({ abi: c.abi, functionName, args }) });
  const salt = BigInt(toHex(randomBytes(16)));
  const predicted = await read(factory, 'predictProxyAddress', [owner.address, salt]);
  const subregistry = process.env.SEPOLIA_EXISTING_SUBREGISTRY ?? predicted;
  if (subregistry !== predicted) {
    const [parent] = await read({ ...userRegistry, address: subregistry }, 'getParent');
    assert.equal(parent, zeroAddress);
  }
  const regInit = encodeFunctionData({ abi: userRegistry.abi, functionName: 'initialize', args: [[{account: owner.address, roleBitmap: 1n | (1n << 8n)}]] });
  const reg = { ...userRegistry, address: subregistry };
  const secret = toHex(randomBytes(32));
  const commitmentArgs = [label, owner.address, secret, subregistry, zeroAddress, duration];
  const commitment = await read(registrar, 'makeCommitment', [...commitmentArgs, zeroHash]);
  const baseline = { owner: owner.address, agent: agent.address, label, subregistry, base: String(base), minAge: String(minAge), balance: String(await rpc.getBalance({ address: owner.address })) };
  console.log(JSON.stringify({step:'E2-baseline', ...baseline}));
  assert.ok(BigInt(baseline.balance) > 10_000_000_000_000_000n);
  const committed = await write(registrar, 'commit', [commitment], 'E2-commit');
  const block = await rpc.getBlock({ blockNumber: committed.blockNumber });
  if (subregistry === predicted) await write(factory, 'deployProxy', [userRegistry.address, salt, regInit], 'E3-deploy');
  assert.notEqual(await rpc.getCode({ address: subregistry }), undefined);
  while ((await rpc.getBlock({ cacheTime: 0 })).timestamp < block.timestamp + minAge) {
    if (Date.now() / 1000 > Number(block.timestamp + minAge + 120n)) throw new Error('Не дождались возраста коммита');
    await new Promise(resolve => setTimeout(resolve, 4_000));
  }
  const mock = { ...token, abi: [...token.abi, ...parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)'])] };
  const balance = await read(mock, 'balanceOf', [owner.address]);
  if (balance < base) await write(token, 'mint', [owner.address, base - balance], 'E2-mint');
  if (await read(mock, 'allowance', [owner.address, registrar.address]) !== base) await write(token, 'approve', [registrar.address, base], 'E2-approve');
  const args = [...commitmentArgs, token.address, zeroHash];
  try {
    await rpc.simulateContract({ ...registrar, functionName: 'register', args, account:owner.address });
  } catch (error) {
    console.error(JSON.stringify({step:'E2-simulation', kind:error.cause?.data?.errorName, selector:error.cause?.raw?.slice(0,10)}));
    throw error;
  }
  await write(registrar, 'register', args, 'E2-register');
  assert.equal(await read(registrar, 'isAvailable', [label]), false);
  assert.equal((await read(ethRegistry, 'getSubregistry', [label])).toLowerCase(), subregistry.toLowerCase());
  return finish(owner, agent, reg, label);
}
async function finish(owner, agent, reg, label) {
  const current = await read(reg, 'getParent');
  if (current[0] === zeroAddress) {
    const nonce = process.env.SEPOLIA_REPLACE_PARENT_NONCE;
    if (nonce != null) assert.equal(await rpc.getTransactionCount({address:owner.address}), Number(nonce));
    await send(owner, 'E3-parent', { to:reg.address, data:encodeFunctionData({abi:reg.abi,functionName:'setParent',args:[ethRegistry.address,label]}), ...(nonce == null ? {} : {nonce:Number(nonce)}) });
  }
  const parent = await read(reg, 'getParent');
  assert.equal(parent[0].toLowerCase(), ethRegistry.address.toLowerCase());
  assert.equal(parent[1], label);
  if ((await rpc.getBalance({ address: agent.address })) < 1_000_000_000_000_000n) {
    await send(owner, 'E7-fund-agent', { to: agent.address, value: 1_000_000_000_000_000n });
  }
  console.log(JSON.stringify({step:'E3-verified', label, subregistry:reg.address, agent:agent.address}));
}
main().catch(error => {
  console.error(error.name, error.shortMessage ?? (error instanceof assert.AssertionError ? error.message : String(error.message).split('\n')[0]));
  process.exitCode = 1;
});
