// Offline tests for the rejection evidence used by scripts/bloxchain/verify.mjs.
// Fixtures are the two recorded Sepolia rejections (receipt, transaction, replayed revert bytes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import accountAbi from '@bloxchain/sdk/abi/BasicAccount.abi.json' with { type: 'json' };
import { explainRejection, isPrunedError, replayOnAny, withArchive } from './evidence.mjs';

const fx = JSON.parse(readFileSync(new URL('./fixtures/rejections.json', import.meta.url)),
  (_, v) => v && typeof v === 'object' && 'bigint' in v ? BigInt(v.bigint) : v);
const account = '0xd328a57225c2132B36cF3764C33858345b3A4a4a';
const owner = '0xa10162AaB281754bb7017248cb6209CF69e1FCA6';
const agent = '0x9502fe1EDD3E9E5047DB2e846189e2FcBe39E644';
const expect = (from, error) => ({ from, to: account, functionName: 'approveTimeLockExecution', args: [4n], error });

test('owner approval before the release time decodes as BeforeReleaseTime', () => {
  const r = explainRejection({ ...fx.ownerTooEarly, abi: accountAbi, expected: expect(owner, 'BeforeReleaseTime') });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'reverted');
  assert.equal(r.error, 'BeforeReleaseTime');
  assert.equal(BigInt(r.errorArgs.releaseTime), 1796555232n); // 2026-12-06T11:07:12Z
  assert.ok(BigInt(r.errorArgs.currentTime) < BigInt(r.errorArgs.releaseTime));
});

test('agent approving its own request decodes as NoPermission for the agent', () => {
  const r = explainRejection({ ...fx.agentApprove, abi: accountAbi, expected: expect(agent, 'NoPermission') });
  assert.equal(r.ok, true);
  assert.equal(r.error, 'NoPermission');
  assert.equal(r.errorArgs.caller.toLowerCase(), agent.toLowerCase());
});

test('a rejection does not pass with the wrong reason, sender, status or missing revert data', () => {
  const base = fx.agentApprove;
  assert.equal(explainRejection({ ...base, abi: accountAbi, expected: expect(agent, 'BeforeReleaseTime') }).ok, false);
  assert.equal(explainRejection({ ...base, abi: accountAbi, expected: expect(owner, 'NoPermission') }).ok, false);
  assert.equal(explainRejection({ ...base, receipt: { ...base.receipt, status: 'success' }, abi: accountAbi, expected: expect(agent, 'NoPermission') }).ok, false);
  assert.equal(explainRejection({ ...base, revertData: undefined, abi: accountAbi, expected: expect(agent, 'NoPermission') }).ok, false);
  assert.equal(explainRejection({ ...base, abi: accountAbi, expected: { ...expect(agent, 'NoPermission'), args: [5n] } }).ok, false);
});

test('pruned history falls back to the archive; other failures are rethrown', async () => {
  const pruned = Object.assign(new Error('RPC Request failed'), { details: 'pruned history unavailable' });
  assert.equal(isPrunedError(new Error('outer', { cause: pruned })), true);
  assert.equal(isPrunedError(new Error('rate limited')), false);
  const archive = { getChainId: async () => 11155111, name: 'archive' };
  assert.equal(await withArchive(async c => { if (c.name !== 'archive') throw pruned; return 'ok'; }, { name: 'primary' }, archive), 'ok');
  await assert.rejects(withArchive(async () => { throw new Error('other failure'); }, {}, archive), /other failure/);
  const wrongChain = { getChainId: async () => 1 };
  await assert.rejects(withArchive(async () => { throw pruned; }, {}, wrongChain), /11155111/);
});

test('revert replay tries the next endpoint when one fails without revert bytes', async () => {
  const tx = { ...fx.agentApprove.tx };
  const down = { call: async () => { throw new Error('timeout'); } };
  const reverting = { call: async () => { throw Object.assign(new Error('reverted'), { data: fx.agentApprove.revertData }); } };
  const r = await replayOnAny([down, reverting], tx);
  assert.equal(r.data, fx.agentApprove.revertData);
  assert.deepEqual(r.errors, ['timeout']);
  const none = await replayOnAny([down], tx);
  assert.equal(none.data, undefined);
});
