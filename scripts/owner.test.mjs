import test from 'node:test';
import assert from 'node:assert/strict';
import { mandateUnits, scheduleAddress } from './owner.mjs';
import { routeRequest } from './route-change.mjs';

test('подпись HIP-755 идёт на адрес самого расписания', () => {
  assert.equal(scheduleAddress('0.0.11717757'), '0x0000000000000000000000000000000000b2cc7d');
  assert.throws(() => scheduleAddress('11717757'));
});
test('мандат — целое число единиц в тестовых пределах', () => {
  assert.equal(mandateUnits('300000'), 300000n);
  for (const bad of ['0', '-1', '1.5', '6000000', '', undefined]) assert.throws(() => mandateUnits(bad));
});
test('смену маршрута подписывает либо ключ агента получателя, либо владелец; чужих меток нет', () => {
  assert.equal(routeRequest('design', 'agent', '--new-account').keyEnv, 'SEPOLIA_AGENT_DESIGN_PRIVATE_KEY');
  assert.equal(routeRequest('dev', 'owner', '--keep').keyEnv, 'SEPOLIA_OWNER_PRIVATE_KEY');
  assert.equal(routeRequest('dev', 'owner', '--keep').fresh, false);
  assert.throws(() => routeRequest('treasury', 'agent', '--keep'));
  assert.throws(() => routeRequest('dev', 'model', '--keep'));
});
