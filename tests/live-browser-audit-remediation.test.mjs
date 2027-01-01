import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const rootPath = fileURLToPath(root);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const legacyEmailPattern = new RegExp(['toolchoicelab', 'contact@gmail.com'].join('\\.'));
const builtHtmlFiles = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name);
  return entry.isDirectory() ? builtHtmlFiles(path) : entry.isFile() && entry.name.endsWith('.html') ? [path] : [];
});

test('public copy uses current privacy/contact language without prototype and draft residue', () => {
  const privacy = read('src/pages/privacy/index.astro');
  const guide = read('src/pages/guides/crm-migration-checklist/index.astro');
  const allRelevant = [privacy, guide, read('src/pages/tools/software-cost-calculator/index.astro'), read('src/pages/tools/requirements-checklist/index.astro'), read('src/pages/disclosure/index.astro')].join('\n');
  assert.match(privacy, /<h1>Privacy Policy<\/h1>/);
  assert.match(privacy, /hello@stackpilotai\.app/);
  assert.doesNotMatch(allRelevant, /Prototype privacy notes|private draft|subject to owner verification|still require owner review|a StackPilot backend/i);
  assert.doesNotMatch(allRelevant, legacyEmailPattern);
  const dist = join(rootPath, 'dist');
  if (existsSync(dist)) for (const path of builtHtmlFiles(dist)) {
    const html = readFileSync(path, 'utf8');
    assert.doesNotMatch(html, /Prototype privacy notes|private draft|subject to owner verification/i, path);
    assert.doesNotMatch(html, legacyEmailPattern, path);
  }
  assert.match(guide, /BUYER GUIDE.*INDEPENDENT B2B SAAS RESEARCH/);
});

test('briefing controls and browser acceptance cover open, next, close, Escape and backdrop', () => {
  const script = read('public/scripts/luminous-bento.js');
  const browser = read('scripts/browser-acceptance.mjs');
  assert.match(script, /modal\.hidden = false/);
  assert.match(script, /event\.key === 'Escape'/);
  assert.match(script, /event\.target === modal/);
  for (const selector of ['data-briefing="hubspot-vs-salesforce-starter"', '#lb-next', '#lb-prev', '#lb-close']) assert.ok(browser.includes(selector), `browser QA should cover ${selector}`);
});

test('calculator exposes selected-horizon totals and 24-month browser coverage', () => {
  const page = read('src/pages/tools/software-cost-calculator/index.astro');
  const browser = read('scripts/browser-acceptance.mjs');
  assert.match(page, /id="cost-selected-total-a"/);
  assert.match(page, /id="cost-selected-total-b"/);
  assert.match(page, /input\.months/);
  assert.match(browser, /selectOption\('24'\)/);
});

test('comparison edits preserve and re-render a displayed comparison', () => {
  const script = read('public/scripts/compare-picker.js');
  assert.match(script, /if \(lastComparedItems\.length >= 2\) compare/);
  assert.match(script, /lastComparedItems = \[\]/);
});

test('profile snapshot fields select distinct vendor documentation rows', () => {
  const profile = read('src/pages/software/[id].astro');
  assert.match(profile, /limitsSnapshot[\s\S]*pricingSnapshot/);
  assert.match(profile, /const limitsSnapshot = distinctSnapshot\([\s\S]*?\[pricingSnapshot\],/);
  const dist = join(rootPath, 'dist');
  if (!existsSync(dist)) return;
  const profiles = builtHtmlFiles(dist).filter(path => /[\\/]software[\\/][^\\/]+[\\/]index\.html$/.test(path));
  assert.equal(profiles.length, 20, 'All 20 software profile routes are built');
  for (const path of profiles) {
    const html = readFileSync(path, 'utf8');
    const price = html.match(/Starting Price Snapshot:<\/strong>\s*([^<]+)/)?.[1]?.trim();
    const limits = html.match(/Key Limits \/ Renewal Watchouts:<\/strong>\s*([^<]+)/)?.[1]?.trim();
    assert.ok(price && limits && price !== limits, `${path} needs separate price and limits snapshot text`);
  }
});

test('homepage Hosting comparison count matches its rendered hosting comparison cards', () => {
  const home = read('src/pages/index.astro');
  assert.match(home, /allComparisons\.filter\([\s\S]*category === 'hosting'/);
  const path = join(rootPath, 'dist/index.html');
  if (!existsSync(path)) return;
  const html = readFileSync(path, 'utf8');
  const count = Number(html.match(/data-ext-filter="Hosting"[^>]*>(?:Managed )?Hosting <span class="pill-count">\((\d+)\)/)?.[1]);
  const cards = [...html.matchAll(/<a class="duel-card[^>]*data-category="Hosting"/g)].length;
  assert.equal(count, cards);
});

test('browser-only tool copy controls provide visible copied feedback', () => {
  for (const path of [
    'src/pages/tools/crm-seat-audit/index.astro',
    'src/pages/tools/crm-migration-readiness/index.astro',
    'src/pages/tools/hosting-cutover-gates/index.astro',
    'src/pages/tools/backup-restore-drill/index.astro',
    'src/pages/tools/hosting-hidden-costs/index.astro',
    'src/pages/tools/seo-audit-scope/index.astro',
    'src/pages/tools/requirements-checklist/index.astro'
  ]) assert.match(read(path), /Copied!/ , `${path} needs inline copy feedback`);
});

