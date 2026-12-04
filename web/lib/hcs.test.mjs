import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeHcsMessage, describeHcs } from './hcs.mjs';
import { formatUnits } from './format.mjs';
import { fixture } from './fixtures-load.mjs';

const topic = fixture('topic-messages.json');

test('decodes the real audit messages of topic 0.0.11717624', () => {
  const [decision, swap] = topic.messages.map(decodeHcsMessage);
  assert.equal(decision.sequence, 2);
  assert.equal(decision.json.disposition, 'HOLD');
  assert.equal(decision.json.scheduleId, '0.0.11717757');
  assert.equal(swap.json.type, 'payrun-testnet-swap');
});
test('describes a decision and its links', () => {
  const d = describeHcs(decodeHcsMessage(topic.messages[0]), { formatUnits });
  assert.equal(d.kind, 'decision');
  assert.equal(d.title, 'Decided HOLD: 0.05 test USDC');
  assert.match(d.reason, /Recent agent/);
  assert.deepEqual(d.links.map((l) => l.label), ['schedule', 'ENS change']);
});
test('describes a swap message', () => {
  const d = describeHcs(decodeHcsMessage(topic.messages[1]), { formatUnits });
  assert.equal(d.kind, 'swap');
  assert.equal(d.title, 'Swap on SaucerSwap testnet: received 1.259109 test USDC');
  assert.equal(d.links[0].txId, '0.0.11713644@1796324679.817426770');
});
test('non-JSON, non-UTF-8 and missing messages do not throw or invent', () => {
  const text = decodeHcsMessage({ sequence_number: 3, consensus_timestamp: '1.1', message: Buffer.from('hello').toString('base64') });
  assert.equal(describeHcs(text, {}).title, 'hello');
  const bad = decodeHcsMessage({ sequence_number: 4, message: Buffer.from([0xff, 0xfe, 0xfd]).toString('base64') });
  assert.ok(bad.error);
  assert.equal(describeHcs(bad, {}).title, 'unreadable message');
  const none = decodeHcsMessage({ sequence_number: 5 });
  assert.ok(none.error);
  const odd = decodeHcsMessage({ message: Buffer.from('{"foo":1}').toString('base64') });
  assert.equal(describeHcs(odd, {}).kind, 'json');
});
