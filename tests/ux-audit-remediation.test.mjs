import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('public editorial copy removes prototype claims and internal UAT/workbench links', () => {
  const footer = read('src/components/PublicFooter.astro');
  const home = read('src/pages/index.astro');
  const methodology = read('src/pages/methodology/index.astro');
  const disclosure = read('src/pages/disclosure/index.astro');
  assert.match(footer, /&copy; \{year\} StackPilot AI\. Independent B2B SaaS research\./);
  assert.doesNotMatch(home, /Preview build identity|Owner UAT worksheet/);
  assert.doesNotMatch(methodology, /early-stage software discovery prototype|six catalog entries|candidate-source research workbench/);
  assert.doesNotMatch(disclosure, /in this prototype/);
  assert.match(disclosure, /paid placements/i);
});

test('Compare Tray handoff emits a/b/c and compare picker accepts a/b/c or legacy tools then renders', () => {
  const tray = read('public/scripts/luminous-bento.js');
  const compare = read('public/scripts/compare-picker.js');
  const page = read('src/pages/compare/index.astro');
  assert.match(tray, /\['a', 'b', 'c'\]\[index\]/);
  assert.match(tray, /#interactive-compare/);
  assert.match(compare, /params\.get\('tools'\)/);
  assert.match(compare, /compare\(\{\s*preventDefault/);
  assert.match(compare, /scrollIntoView/);
  assert.match(page, /id="interactive-compare"/);
  assert.match(compare, /snapshotRows|snapshot\.rows/);
});

test('home and profile data distinguish dated vendor documentation from suitability', () => {
  const home = read('src/pages/index.astro');
  const profile = read('src/pages/software/[id].astro');
  const css = read('public/styles/executive-theme.css');
  assert.match(home, /Vendor-Doc Checked/);
  assert.match(home, /Independent B2B SaaS research with dated vendor-documentation snapshots/);
  assert.doesNotMatch(home, /unverified software candidates/);
  assert.doesNotMatch(home, /Team size and budget do not change the results/);
  assert.match(profile, /At-a-Glance Snapshot/);
  assert.match(profile, /Vendor-Doc Checked/);
  assert.match(css, /\.filter-pill\[aria-pressed="true"\]/);
  assert.match(css, /\.compare-toggle-btn\[aria-pressed="true"\]/);
});

test('cost calculator uses a structured summary and safe text-only client updates', () => {
  const page = read('src/pages/tools/software-cost-calculator/index.astro');
  assert.match(page, /id="cost-summary"/);
  assert.match(page, /Copy Summary/);
  assert.doesNotMatch(page, /<textarea\b/);
  assert.doesNotMatch(page, /\.innerHTML\b/);
  assert.match(page, /textContent/);
});

test('built public sitemap routes contain no prototype or internal link labels', () => {
  if (!existsSync(new URL('../dist/index.html', import.meta.url))) return;
  const sitemap = read('public/sitemap.xml');
  const routes = [...sitemap.matchAll(/<loc>https:\/\/stackpilotai\.app(\/[^<]*)<\/loc>/g)].map((match) => match[1]);
  for (const route of routes) {
    const htmlPath = route === '/' ? 'dist/index.html' : `dist${route}index.html`;
    const html = readFileSync(new URL('../' + htmlPath, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /working name|Owner UAT|Preview build identity|six catalog entries|do not change the results|early-stage software discovery prototype|PRELAUNCH GUIDE/i, route);
  }
});
