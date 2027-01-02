import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const tools = [
  'crm-seat-audit', 'requirements-checklist', 'crm-migration-readiness',
  'hosting-cutover-gates', 'backup-restore-drill', 'hosting-hidden-costs', 'seo-audit-scope'
];

test('all seven local tools render structured result summaries and retain plain-text copy feedback', () => {
  for (const slug of tools) {
    const source = read(`../src/pages/tools/${slug}/index.astro`);
    assert.match(source, /data-tool-summary|id="[a-z-]+-summary"/, `${slug} has a structured summary target`);
    assert.match(source, /tool-summary\.mjs/, `${slug} uses the safe shared renderer`);
    assert.match(source, /View plain-text report|report-details/, `${slug} retains a plain-text report view`);
    assert.match(source, /Copied!/, `${slug} gives temporary successful-copy feedback`);
    assert.match(source, /<textarea[^>]+readonly/, `${slug} preserves the export text source`);
  }
  const helper = read('../src/lib/tool-summary.mjs');
  assert.match(helper, /createElement/);
  assert.match(helper, /textContent/);
  assert.doesNotMatch(helper, /innerHTML/);
});

test('homepage briefing dot state is rendered from the current slide index', () => {
  const script = read('../public/scripts/luminous-bento.js');
  assert.match(script, /dots\.forEach\(\(dot, i\) => dot\.setAttribute\('aria-pressed', String\(i === slideIdx\)\)\)/);
  const home = read('../src/pages/index.astro');
  assert.match(home, /data-lb-dot="0"[^>]*aria-pressed="true"/);
  assert.match(home, /data-lb-dot="3"/);
});

test('homepage All comparison count is based on the cards rendered by the same collection', () => {
  const home = read('../src/pages/index.astro');
  assert.match(home, /data-ext-filter="All"[\s\S]{0,100}allComparisons\.length/);
});

test('home cost-share totals remain single-line and numeric totals do not wrap', () => {
  const css = read('../public/styles/executive-theme.css');
  assert.match(css, /\.ring-stat[\s\S]{0,260}display:\s*flex/);
  assert.match(css, /\.ring-stat\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.ring-stat-value\s*\{[^}]*white-space:\s*nowrap/);
  const keyframesIdx = css.indexOf('/* Pure-CSS Keyframes */');
  const mobileRing = css.slice(css.lastIndexOf('@media (max-width: 640px)', keyframesIdx), keyframesIdx);
  assert.match(mobileRing, /\.ring-stat-label\s*\{[^}]*white-space:\s*normal/);
  assert.match(mobileRing, /\.ring-stat-label\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test('directory selection controls use focus-visible rings without grey focus fills', () => {
  const css = read('../public/styles/executive-theme.css');
  assert.match(css, /\.filter-pill:focus-visible[\s\S]{0,180}outline:\s*2px solid/);
  assert.match(css, /\.compare-toggle-btn:focus-visible[\s\S]{0,180}outline:\s*2px solid/);
});

test('directory filter chips snap to their pressed-state backgrounds without inheriting button hover fills', () => {
  const css = read('../public/styles/executive-theme.css');
  const chipRule = css.match(/\.filter-pill\s*\{([^}]*)\}/)?.[1] || '';
  const toggleRule = css.match(/\.compare-toggle-btn\s*\{([^}]*)\}/)?.[1] || '';
  const inactiveRule = css.match(/\.filter-pill\[aria-pressed="false"\]\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(chipRule, /transition\s*:\s*background-color\s+0s\s*;/);
  assert.match(toggleRule, /transition\s*:\s*background\s+0s\s*,/);
  assert.match(inactiveRule, /background\s*:\s*#FFFFFF\s*;/);
  assert.match(css, /\.filter-pill\[aria-pressed="false"\]:focus-visible\s*\{[^}]*background\s*:\s*#FFFFFF\s*;/);
  assert.match(css, /\.filter-pill\[aria-pressed="false"\]:hover\s*\{[^}]*background\s*:\s*#FFFFFF\s*;/);
  assert.match(read('../scripts/browser-acceptance.mjs'), /waitForFunction\(\(\) => getComputedStyle\(document\.querySelector\('\[data-filter-cat="All"\]'\)\)\.backgroundColor === 'rgb\(255, 255, 255\)', null, \{ timeout: 1000 \}\)/);
});

test('profile limit snapshot uses documented non-price evidence and gives an actionable fallback', () => {
  const profile = read('../src/pages/software/[id].astro');
  assert.match(profile, /distinctSnapshot\([\s\S]{0,500}limitsSnapshot/);
  assert.match(profile, /Verify seat minimums, add-on gates, and annual renewal terms directly on the vendor.s pricing page\./);
});

test('comparison offers print brief and identifies StackPilot AI in local-download status', () => {
  const page = read('../src/pages/compare/index.astro');
  assert.match(page, /id="print-comparison"/);
  const script = read('../public/scripts/compare-picker.js');
  assert.match(script, /window\.print\(\)/);
  assert.match(script, /No data was sent to StackPilot AI\./);
  const css = read('../public/styles/executive-theme.css');
  assert.match(css, /@media print/);
});

test('CRM and hosting migration guides include linked contents, evidence callout, and safe Shorts preview', () => {
  for (const slug of ['crm-migration-checklist', 'hosting-migration-checklist']) {
    const page = read(`../src/pages/guides/${slug}/index.astro`);
    assert.match(page, /Table of contents|On this page/i, `${slug} has a contents heading`);
    assert.match(page, /href="#[-a-z0-9]+"/i, `${slug} has in-page section links`);
    for (const [, fragment] of page.matchAll(/href="#([-a-z0-9]+)"/gi)) {
      assert.match(page, new RegExp(`id="${fragment}"`), `${slug} resolves #${fragment}`);
    }
    assert.match(page, /Pre-Migration|Evidence/i, `${slug} marks its evidence/migration callout`);
    assert.match(page, /<ShortPreview targetSlug=/);
    assert.doesNotMatch(page, /youtube\.com\/embed|i\.ytimg\.com/);
  }
  assert.match(read('../src/components/ShortPreview.astro'), /Watch StackPilot AI Shorts/);
});
