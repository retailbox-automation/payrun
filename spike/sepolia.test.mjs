import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ens from './sepolia.mjs';

test('разрешена только Sepolia, даже если upstream ответил другим chain ID', () => {
  assert.equal(typeof ens.assertSepolia, 'function');
  assert.doesNotThrow(() => ens.assertSepolia(11155111));
  for (const id of [1, 295, 296, 0, undefined, '11155111']) {
    assert.throws(() => ens.assertSepolia(id), /Sepolia/);
  }
});
