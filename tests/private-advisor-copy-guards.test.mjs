import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const home = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
const privacy = readFileSync(new URL('../src/pages/privacy/index.astro', import.meta.url), 'utf8');

test('homepage offers direct category discovery without unsupported advisor or ranking claims', () => {
  assert.match(home, /Browse software by category/);
  assert.match(home, /\/software\/\?q=CRM/);
  assert.doesNotMatch(home, /Category matches \(alphabetical, unranked\)/);
  assert.doesNotMatch(home, /recommend\(products, \{ goal, team, budget \}\)/);
});

test('privacy notes identify Cloudflare edge request handling without Netlify Web Analytics', () => {
  assert.match(privacy, /Cloudflare edge services/);
  assert.doesNotMatch(privacy, /Netlify Web Analytics/);
  assert.match(privacy, /IP addresses/);
});
