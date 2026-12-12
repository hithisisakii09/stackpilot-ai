import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('../scripts/browser-acceptance.mjs', import.meta.url), 'utf8');

test('browser acceptance follows homepage category browsing instead of the removed advisor form', () => {
  assert.doesNotMatch(script, /#(?:goal|team|budget|recommend|result)\b/);
  assert.match(script, /data-shortlist-cat="SEO"/);
  assert.match(script, /#shortlist-items/);
  assert.match(script, /Choose your next step/);
});

test('browser acceptance covers directory Compare Tray a/b/c handoff and compare auto-render', () => {
  assert.match(script, /data-compare-pick/);
  assert.match(script, /#compare-tray/);
  assert.match(script, /searchParams\.get\(['"]a['"]\)/);
  assert.match(script, /searchParams\.get\(['"]b['"]\)/);
  assert.match(script, /searchParams\.get\(['"]c['"]\)/);
  assert.match(script, /#comparison-table/);
  assert.match(script, /#comparison-cost-estimate/);
});

test('browser acceptance verifies calculator structured summary and copy feedback', () => {
  assert.doesNotMatch(script, /#cost-report\b/);
  assert.match(script, /#cost-summary-text/);
  assert.match(script, /#cost-monthly-a/);
  assert.match(script, /#cost-year-a/);
  assert.match(script, /#cost-three-year-a/);
  assert.match(script, /#cost-three-year-b/);
  assert.match(script, /#cost-copy/);
  assert.match(script, /Estimate copied/);
});
