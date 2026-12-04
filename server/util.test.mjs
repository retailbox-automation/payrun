import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateArguments } from './schema.mjs';
import { createRateLimiter, clientKey } from './rate-limit.mjs';
import { createTtlCache } from './cache.mjs';

const schema = { type: 'object', additionalProperties: false, required: ['runId'],
  properties: { runId: { type: 'string', maxLength: 10, pattern: '^[a-z0-9-]+$' }, kind: { type: 'string', enum: ['a', 'b'] } } };

test('validateArguments accepts good input and names the first problem otherwise', () => {
  assert.equal(validateArguments(schema, { runId: 'run-1' }), null);
  assert.match(validateArguments(schema, {}), /missing required argument "runId"/);
  assert.match(validateArguments(schema, { runId: 5 }), /must be a string/);
  assert.match(validateArguments(schema, { runId: 'x'.repeat(11) }), /longer than 10/);
  assert.match(validateArguments(schema, { runId: '../etc' }), /invalid format/);
  assert.match(validateArguments(schema, { runId: 'ok', kind: 'c' }), /must be one of: a, b/);
  assert.match(validateArguments(schema, { runId: 'ok', extra: 1 }), /unknown argument "extra"/);
  assert.match(validateArguments(schema, { runId: 'ok', __proto__x: 1 }), /unknown argument/);
  assert.match(validateArguments(schema, []), /JSON object/);
  assert.match(validateArguments(schema, 'x'), /JSON object/);
  assert.equal(validateArguments({ type: 'object', properties: {} }, undefined), null);
});

test('rate limiter: allows the limit, blocks the next, resets per window, separates keys', () => {
  let t = 1000;
  const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => t });
  assert.deepEqual([1, 2, 3].map(() => limiter.check('a').allowed), [true, true, true]);
  const blocked = limiter.check('a');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 60);
  assert.equal(limiter.check('b').allowed, true);
  t += 60_000;
  assert.equal(limiter.check('a').allowed, true);
});

test('rate limiter stays bounded under many distinct keys', () => {
  let t = 0;
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 100, now: () => t });
  for (let i = 0; i < 1000; i++) limiter.check(`ip-${i}`);
  assert.ok(limiter.size() <= 100, `size ${limiter.size()}`);
  assert.throws(() => createRateLimiter({ limit: 0 }), RangeError);
});

test('clientKey: first X-Forwarded-For hop behind the proxy, socket address otherwise, junk ignored', () => {
  const req = headers => ({ headers, socket: { remoteAddress: '10.0.0.9' } });
  assert.equal(clientKey(req({ 'x-forwarded-for': '203.0.113.7, 10.1.1.1' })), '203.0.113.7');
  assert.equal(clientKey(req({ 'x-forwarded-for': '2001:db8::1' })), '2001:db8::1');
  assert.equal(clientKey(req({ 'x-forwarded-for': 'not an ip!' })), '10.0.0.9');
  assert.equal(clientKey(req({})), '10.0.0.9');
  assert.equal(clientKey(req({ 'x-forwarded-for': '203.0.113.7' }), { trustProxy: false }), '10.0.0.9');
});

test('ttl cache shares one call inside the ttl, reloads after it, and never caches a failure', async () => {
  let t = 0, calls = 0;
  const cache = createTtlCache({ ttlMs: 10_000, now: () => t });
  const load = async () => ++calls;
  assert.deepEqual(await Promise.all([cache.get('k', load), cache.get('k', load)]), [1, 1]);
  t = 9_999; assert.equal(await cache.get('k', load), 1);
  t = 10_001; assert.equal(await cache.get('k', load), 2);
  let fails = 0;
  const bad = async () => { fails++; throw new Error('boom'); };
  await assert.rejects(cache.get('bad', bad), /boom/);
  await assert.rejects(cache.get('bad', bad), /boom/);
  assert.equal(fails, 2);
  assert.equal(cache.size(), 1);
});
