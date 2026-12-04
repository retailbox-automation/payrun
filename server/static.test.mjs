import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveStaticPath, cacheControlFor, MIME } from './static.mjs';

const root = '/srv/app/web';

test('resolveStaticPath keeps every result inside the web root', () => {
  assert.equal(resolveStaticPath(root, '/'), root);
  assert.equal(resolveStaticPath(root, '/index.html'), '/srv/app/web/index.html');
  assert.equal(resolveStaticPath(root, '/data/runs/index.json'), '/srv/app/web/data/runs/index.json');
  assert.equal(resolveStaticPath(root, '/a//b/./c.txt') , null, 'dot segments are refused outright');
});

test('resolveStaticPath refuses traversal in every encoding, NUL, backslashes and hidden files', () => {
  for (const bad of ['/../config/payees.json', '/..', '/data/../../config/payees.json', '/%2e%2e/config/payees.json', '/%2E%2E/x',
    '/..%2fconfig%2fpayees.json', '/data/%2e%2e/%2e%2e/x', '/%00', '/a%00b', '/\\..\\config', '/..%5cconfig', '/.env', '/data/.git/config',
    '/%', '/%zz', 'no-leading-slash', '//..//x']) {
    assert.equal(resolveStaticPath(root, bad), null, bad);
  }
});

test('cache policy: data is cached for seconds, pages for a minute, assets for minutes', () => {
  assert.equal(cacheControlFor('/data/runs/index.json'), 'public, max-age=10');
  assert.equal(cacheControlFor('/'), 'public, max-age=60');
  assert.equal(cacheControlFor('/index.html'), 'public, max-age=60');
  assert.equal(cacheControlFor('/app.js'), 'public, max-age=300');
});

test('MIME table covers what a static demo page needs', () => {
  assert.match(MIME['.html'], /^text\/html/);
  assert.match(MIME['.js'], /^text\/javascript/);
  assert.match(MIME['.json'], /^application\/json/);
  assert.equal(MIME['.svg'], 'image/svg+xml');
  assert.equal(MIME['.png'], 'image/png');
});
