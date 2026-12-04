import test from 'node:test';
import assert from 'node:assert/strict';
import { erc7930, ensip25Key, registrationFile, REGISTRY } from './add-agent-identity.mjs';
test('ERC-7930 совпадает с примером ENSIP-25 (mainnet, реестр 0x8004A169…)', () => {
  assert.equal(erc7930(1, '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432'), '0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432');
  assert.equal(erc7930(296, '0x0000000000000000000000000000000000001549'), '0x00010000020128140000000000000000000000000000000000001549');
});
test('ключ ENSIP-25 для Sepolia и файл регистрации с ENS-сервисом и обратной ссылкой на реестр', () => {
  assert.equal(ensip25Key(7), `agent-registration[0x00010000' + '03aa36a714' + '8004a818bfb912233c491871b3d84c89a494bd9e][7]`.replace(/' \+ '/g, ''));
  const json = JSON.parse(Buffer.from(registrationFile(7).split(',')[1], 'base64').toString());
  assert.ok(json.services.some(s => s.name === 'ENS' && s.endpoint === 'treasury.payrun.eth'));
  assert.deepEqual(json.registrations, [{ agentId: 7, agentRegistry: `eip155:11155111:${REGISTRY}` }]);
});
