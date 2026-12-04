import test from 'node:test';
import assert from 'node:assert/strict';
import { CONTEXT, ENDPOINTS, treasuryRecords } from './add-treasury.mjs';
test('ENSIP-26: agent-context + agent-endpoint[mcp|web], URL-значения, контекст короткий и без секретов', () => {
  const keys = treasuryRecords().map(r => r[1]);
  assert.deepEqual(keys, ['agent-context', 'agent-endpoint[mcp]', 'agent-endpoint[web]']);
  for (const url of Object.values(ENDPOINTS)) assert.match(url, /^https:\/\/payrun\.retailbox-automation\.com\//);
  assert.ok(CONTEXT.length < 900 && /read-only/.test(CONTEXT) && !/0x[0-9a-f]{64}/i.test(CONTEXT));
});
