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

test('category expectations match homepage code-point sort and comparison locale sort', () => {
  assert.match(script, /label: 'SEO', names: \['Ahrefs', 'Mangools', 'Moz Pro', 'SE Ranking', 'Screaming Frog SEO Spider', 'Semrush'\]/);
  assert.match(script, /label: 'CRM', names: \['ActiveCampaign', 'Close', 'Freshsales', 'HubSpot', 'Pipedrive', 'Salesforce Starter', 'Zoho CRM', 'monday CRM'\]/);
  assert.match(script, /\['Ahrefs', 'Mangools', 'Moz Pro', 'Screaming Frog SEO Spider', 'SE Ranking', 'Semrush'\]/);
  assert.match(script, /links\.map\(link => link\.lastElementChild\?\.textContent\?\.trim\(\)\)\.sort\(\)[\s\S]*?\['Ahrefs','Mangools','Moz Pro','SE Ranking','Screaming Frog SEO Spider','Semrush'\]/);
});

test('browser acceptance covers directory Compare Tray a/b/c handoff and compare auto-render', () => {
  assert.match(script, /data-compare-pick/);
  assert.match(script, /#compare-tray/);
  assert.match(script, /searchParams\.get\(['"]a['"]\)/);
  assert.match(script, /searchParams\.get\(['"]b['"]\)/);
  assert.match(script, /searchParams\.get\(['"]c['"]\)/);
  assert.match(script, /#comparison-table/);
  assert.match(script, /#comparison-cost-estimate/);
  assert.match(script, /assert\.equal\(await page\.locator\('#comparison-table thead th'\)\.count\(\), 4, 'Three tray selections auto-render on arrival'\)/);
  assert.match(script, /\/\/ External-only,[\s\S]*?assert\.equal\(await page\.locator\('#comparison-table thead th'\)\.count\(\), 4,[\s\S]*?\);[\s\S]*?assert\.match\(await panel\.innerText\(\), \/HubSpot vs Pipedrive vs Close\/\);/);
  assert.match(script, /assert\.equal\(await page\.locator\('#comparison-table thead th'\)\.count\(\),3,'Valid a\/b URL selections auto-render'\)/);
  assert.match(script, /HubSpot vs Pipedrive vs Close/);
  assert.match(script, /waitForFunction\(\(\) => getComputedStyle\(document\.querySelector\('\[data-compare-pick="close"\]'\)\)\.color === 'rgb\(255, 255, 255\)'/);
});

test('browser acceptance verifies calculator structured summary and copy feedback', () => {
  assert.doesNotMatch(script, /#cost-report\b/);
  assert.match(script, /#cost-summary-text/);
  assert.match(script, /#cost-monthly-a/);
  assert.match(script, /#cost-year-a/);
  assert.match(script, /#cost-three-year-a/);
  assert.match(script, /#cost-three-year-b/);
  assert.match(script, /#cost-copy/);
  assert.match(script, /Option B is lower by INR \\d/);
  assert.match(script, /Buyer-entered estimates only; verify vendor pricing/);
  assert.match(script, /Estimate copied/);
  assert.match(script, /await page\.waitForFunction\(\(\) => \/Estimate copied\|Clipboard unavailable\//);
});
