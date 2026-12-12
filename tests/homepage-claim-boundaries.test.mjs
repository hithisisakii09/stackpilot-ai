import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const home = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');

test('homepage avoids claiming independent recommendations before review', () => {
  assert.doesNotMatch(home, /Independent SaaS recommendations/i);
  assert.doesNotMatch(home, /Grow without guesswork/i);
  assert.doesNotMatch(home, /Find my stack/i);
  assert.match(home, /Vendor-Doc Checked/);
  assert.match(home, /Profiles are unranked/i);
});

test('homepage category discovery does not imply personalization or paid rankings', () => {
  assert.match(home, /Browse software by category/);
  assert.doesNotMatch(home, /Team size and budget do not change the results/i);
  assert.match(home, /do not represent personalized recommendations/i);
});
