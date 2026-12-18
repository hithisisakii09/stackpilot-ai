import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

test('Cloudflare configuration replaces legacy netlify.toml for static deployment', () => {
  assert.equal(existsSync('netlify.toml'), false, 'stale netlify.toml must be removed');
  const wrangler = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  assert.equal(wrangler.assets.directory, './dist');
});
