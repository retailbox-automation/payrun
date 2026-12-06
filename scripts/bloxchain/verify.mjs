// Re-read the Bloxchain governed-permission demo from Sepolia. No keys needed, read-only.
//   node scripts/bloxchain/verify.mjs [--json]
// Exit code 0 only when every check passes.
//
// Account state is read through @bloxchain/sdk (BasicFactory, GuardController, readInnerOutcomes,
// decodeRevert). The resolver permission and raw receipts are read with viem. Old blocks and logs
// that the public RPC has pruned are read from an archive endpoint instead (same as get_payee).
import { createPublicClient, http, decodeAbiParameters, parseAbiParameters, isAddressEqual, toFunctionSelector } from 'viem';
import { sepolia } from 'viem/chains';
import { pathToFileURL } from 'node:url';
import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' };
import accountAbi from '@bloxchain/sdk/abi/BasicAccount.abi.json' with { type: 'json' };
import { BasicFactory, GuardController, assertNetworkIsOfficial, getOfficialBasicMint, readInnerOutcomes, resolveOfficialNetwork, txStatusName } from '@bloxchain/sdk';
import { permissioned, ur } from '../../spike/ens-v2.mjs';
import { assertSepolia } from '../../spike/sepolia.mjs';
import { explainRejection, replayOnAny, withArchive } from './evidence.mjs';

export const DEMO = {
  account: '0xd328a57225c2132B36cF3764C33858345b3A4a4a',
  owner: '0xa10162AaB281754bb7017248cb6209CF69e1FCA6',
  broadcaster: '0x89DDC1d5fEF4405E1BF91a4cAc610970e71E07FF',
  recovery: '0x981C51AF2139557135a953514f7212C8fAFE8B32',
  agent: '0x9502fe1EDD3E9E5047DB2e846189e2FcBe39E644',
  resolverName: 'gov.payrun.eth',
  resolver: '0x9B16CbdD90cf2aaAC0C546fAbEc99dD73023F740',
  timeLockSec: 86400n,
  requestId: 4n,
  tx: {
    mint: '0x1769fe5cf2b802b31ecc20d0875f05d1da86b7466da88c6d7e613c3dfc3a3774',
    request: '0xef2cf641c40d4302e1bbf163902086e1c362137b8d261615a2cadb1cc28d8b23',
    ownerTooEarly: '0x57e39ccb1f0071a2d148321261c01003a12caa046281dd680a7942a5b6e023fa',
    agentApprove: '0x145f322e0f27c464635b3765ea9ef27910bb5c7f51490bf803f257b36d82f5b7',
    approved: '0x2d73f38c4ea4cca9cd4c422e1d8c99a43187a2ccf03c5bf3612eb77d50cc2948',
  },
};
const GRANT = toFunctionSelector('grantSetterRoles(bytes,address)');
const PRIMARY_RPC = process.env.SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';
const ARCHIVE_RPC = process.env.SEPOLIA_ARCHIVE_RPC_URL ?? 'https://sepolia.gateway.tenderly.co';
const client = url => createPublicClient({ chain: sepolia, transport: http(url, { timeout: 15_000, retryCount: 1 }) });
const json = x => JSON.stringify(x, (_, v) => typeof v === 'bigint' ? String(v) : v);
const iso = s => new Date(Number(s) * 1000).toISOString();

export async function verifyBloxchain({ primary = client(PRIMARY_RPC), archive = client(ARCHIVE_RPC) } = {}) {
  const checks = [];
  const check = (claim, ok, detail = '') => checks.push({ claim, ok: Boolean(ok), detail });
  assertSepolia(await primary.getChainId());

  // 1. The account: official factory lineage, owner, broadcaster, recovery, delay.
  const network = resolveOfficialNetwork(official, 11155111);
  assertNetworkIsOfficial(network);
  const { factory: factoryAddress } = getOfficialBasicMint(network);
  const factory = new BasicFactory(primary, undefined, factoryAddress, sepolia);
  const account = new GuardController(primary, undefined, DEMO.account, sepolia, DEMO.owner);
  const [isClone, owner, broadcasters, recovery, delay] = await Promise.all([
    factory.isClone(DEMO.account), account.owner(), account.getBroadcasters(), account.getRecovery(), account.getTimeLockPeriodSec()]);
  check(`account ${DEMO.account} was minted by the official BasicFactory ${factoryAddress} (${network.catalog ?? official.networks.sepolia.catalog})`, isClone);
  check(`owner is ${DEMO.owner}`, isAddressEqual(owner, DEMO.owner), owner);
  check(`broadcaster is ${DEMO.broadcaster}`, broadcasters.length === 1 && isAddressEqual(broadcasters[0], DEMO.broadcaster), broadcasters.join(','));
  check(`recovery is ${DEMO.recovery}`, isAddressEqual(recovery, DEMO.recovery), recovery);
  check(`time lock is ${DEMO.timeLockSec} s`, delay === DEMO.timeLockSec, String(delay));

  // 2. The only whitelisted target for grantSetterRoles is the isolated resolver, and the name points to it.
  const [targets, nameResolver] = await Promise.all([
    account.getFunctionWhitelistTargets(GRANT),
    primary.getEnsResolver({ name: DEMO.resolverName, universalResolverAddress: ur.address })]);
  check(`whitelist for grantSetterRoles (${GRANT}) is exactly [${DEMO.resolver}]`, targets.length === 1 && isAddressEqual(targets[0], DEMO.resolver), targets.join(','));
  check(`${DEMO.resolverName} resolves through the isolated resolver ${DEMO.resolver}`, isAddressEqual(nameResolver, DEMO.resolver), nameResolver);

  // 3. Request #4: who asked, for what, and its final state.
  const record = await account.getTransaction(DEMO.requestId);
  const [setter, grantee] = decodeAbiParameters(parseAbiParameters('bytes, address'), record.params.executionParams);
  check(`request #${DEMO.requestId} was made by the agent ${DEMO.agent} for grantSetterRoles on the resolver`,
    isAddressEqual(record.params.requester, DEMO.agent) && isAddressEqual(record.params.target, DEMO.resolver)
    && record.params.executionSelector === GRANT && isAddressEqual(grantee, DEMO.agent));
  check(`request #${DEMO.requestId} status is COMPLETED`, txStatusName(record.status) === 'COMPLETED', `${txStatusName(record.status)}, release time ${iso(record.releaseTime)}`);

  // 4. The approval receipt: sent by the owner after the release time, inner outcome COMPLETED.
  const approved = await withArchive(c => c.getTransactionReceipt({ hash: DEMO.tx.approved }), primary, archive);
  const approvedTx = await withArchive(c => c.getTransaction({ hash: DEMO.tx.approved }), primary, archive);
  const approvedBlock = await withArchive(c => c.getBlock({ blockNumber: approved.blockNumber }), primary, archive);
  const inner = readInnerOutcomes(approved).find(o => o.txId === DEMO.requestId);
  check(`approval ${DEMO.tx.approved.slice(0, 10)}… by the owner after release: receipt success, inner COMPLETED`,
    approved.status === 'success' && isAddressEqual(approvedTx.from, DEMO.owner) && approvedBlock.timestamp >= record.releaseTime && inner?.statusName === 'COMPLETED',
    `block ${approved.blockNumber} at ${iso(approvedBlock.timestamp)}, inner ${inner?.statusName}`);

  // 5. The permission now exists on the resolver.
  const [, resource, role] = await primary.readContract({ ...permissioned, address: DEMO.resolver, functionName: 'decodeSetter', args: [setter] });
  const has = await primary.readContract({ ...permissioned, address: DEMO.resolver, functionName: 'hasRoles', args: [resource, role, DEMO.agent] });
  check(`resolver hasRoles(agent, setAddress for ${DEMO.resolverName}) is true`, has === true, String(has));

  // 6. Two rejected actions, explained from their receipts and replayed revert data.
  const rejections = [
    ['owner approves before the release time', DEMO.tx.ownerTooEarly, DEMO.owner, 'BeforeReleaseTime'],
    ['agent tries to approve its own request', DEMO.tx.agentApprove, DEMO.agent, 'NoPermission'],
  ];
  for (const [label, hash, from, error] of rejections) {
    const [receipt, tx] = await Promise.all([
      withArchive(c => c.getTransactionReceipt({ hash }), primary, archive),
      withArchive(c => c.getTransaction({ hash }), primary, archive)]);
    const { data: revertData, errors } = await replayOnAny([primary, archive], tx);
    const r = explainRejection({ receipt, tx, revertData, abi: accountAbi,
      expected: { from, to: DEMO.account, functionName: 'approveTimeLockExecution', args: [DEMO.requestId], error } });
    check(`REJECTED: ${label} (${hash.slice(0, 10)}…): ${r.status}, ${r.functionName}(${r.args.join(',')}), ${r.error ?? 'no revert data'}`, r.ok,
      `${r.message ?? ''} ${json(r.errorArgs)}${errors.length ? ` (replay errors: ${errors.join('; ')})` : ''}`.trim());
  }
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const checks = await verifyBloxchain();
  if (process.argv.includes('--json')) console.log(JSON.stringify(checks, null, 2));
  else for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.claim}${c.detail ? `\n      ${c.detail}` : ''}`);
  const failed = checks.filter(c => !c.ok).length;
  console.log(`\n${checks.length} checks, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
