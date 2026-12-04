import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashDomain, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { consent, decodeChains, decodeList, encodeChains, encodeList, encodeProof, listKey, proofKey, verifyProof } from './add-owned-accounts.mjs';

// Throwaway test key (Hardhat account #1), never used on any network by this project.
const signer = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const NAME = 'treasury.payrun.eth', NOW = 1_796_400_000;

test('typed data matches the ENSIP-28 constants (Consent type hash, Sepolia domain separator)', () => {
  assert.equal(keccak256(toBytes('Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)')),
    '0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d');
  const { domain } = consent(NAME, 296, signer.address, NOW + 1);
  assert.equal(hashDomain({ domain, types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }] } }),
    '0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6');
});

test('record keys and list encoding follow the spec', () => {
  assert.equal(listKey(296), 'accounts[296]');
  assert.equal(proofKey(296, '0x68521CCF0fa909db98ed98af083656921b20407e'), 'accounts[296][0x68521ccf0fa909db98ed98af083656921b20407e]');
  const list = encodeList([signer.address, '0x68521ccf0fa909db98ed98af083656921b20407e']);
  assert.equal((list.length - 2) / 64, 2);
  assert.deepEqual(decodeList(list).map(a => a.toLowerCase()), [signer.address.toLowerCase(), '0x68521ccf0fa909db98ed98af083656921b20407e']);
  assert.deepEqual(decodeChains(encodeChains([296, 11155111])), [296n, 11155111n]);
  assert.throws(() => decodeList('0x1234'));
});

test('a consent signed by the account verifies; copied to another name, chain or account it does not', async () => {
  const expiresAt = NOW + 90 * 86400;
  const value = encodeProof(expiresAt, await signer.signTypedData(consent(NAME, 296, signer.address, expiresAt)));
  assert.equal((await verifyProof({ name: NAME, accountChainId: 296, account: signer.address, value, now: NOW })).ok, true);
  assert.equal((await verifyProof({ name: 'design.payrun.eth', accountChainId: 296, account: signer.address, value, now: NOW })).ok, false);
  assert.equal((await verifyProof({ name: NAME, accountChainId: 11155111, account: signer.address, value, now: NOW })).ok, false);
  assert.equal((await verifyProof({ name: NAME, accountChainId: 296, account: '0x68521ccf0fa909db98ed98af083656921b20407e', value, now: NOW })).ok, false);
});

test('the owner cannot consent for an account it does not control', async () => {
  const other = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
  const expiresAt = NOW + 86400;
  const value = encodeProof(expiresAt, await other.signTypedData(consent(NAME, 296, signer.address, expiresAt)));
  const r = await verifyProof({ name: NAME, accountChainId: 296, account: signer.address, value, now: NOW });
  assert.equal(r.ok, false); assert.match(r.reason, /signed by/);
});

test('expiry rules: zero, past, more than two years ahead, empty signature, contract account', async () => {
  const sign = async e => encodeProof(e, await signer.signTypedData(consent(NAME, 296, signer.address, e)));
  const check = async (value, extra = {}) => (await verifyProof({ name: NAME, accountChainId: 296, account: signer.address, value, now: NOW, ...extra })).reason;
  assert.equal(await check(await sign(0)), 'expiresAt is zero');
  assert.equal(await check(await sign(NOW)), 'expired');
  assert.equal(await check(await sign(NOW + 3 * 365 * 86400)), 'expires more than two years ahead');
  assert.equal(await check(encodeProof(NOW + 10, '0x')), 'empty signature');
  assert.equal(await check(await sign(NOW + 10), { hasCode: true }), 'contract account: ERC-1271 check not implemented here');
  assert.equal(await check('0x'), 'no proof record');
});
