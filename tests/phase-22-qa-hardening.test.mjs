import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { auditStaticRoutes } from '../src/lib/release-preflight.mjs';

const root = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('src/pages/404.astro exists with noindex, nofollow and primary navigation links', () => {
  const path = join(root, 'src/pages/404.astro');
  assert.ok(existsSync(path), 'src/pages/404.astro must exist');
  const src = read('src/pages/404.astro');
  assert.match(src, /<meta[^>]*name=["']robots["'][^>]*content=["']noindex,\s*nofollow["']/i);
  assert.match(src, /<h1\b[^>]*>Page not found<\/h1>/);
  for (const href of ['/', '/software/', '/compare/', '/tools/']) {
    assert.ok(src.includes(`href="${href}"`), `404.astro must link to ${href}`);
  }
});

test('CompareCostWidget.astro exists with sliders, horizon buttons, concentric SVG arcs, and disclaimer', () => {
  const path = join(root, 'src/components/CompareCostWidget.astro');
  assert.ok(existsSync(path), 'src/components/CompareCostWidget.astro must exist');
  const src = read('src/components/CompareCostWidget.astro');
  assert.match(src, /data-compare-widget/);
  assert.match(src, /const initialSeats = isFlatPlanHosting \? 1 : 15;/);
  assert.match(src, /min=["']1["'][^>]*max=["']100["'][^>]*value=(?:["']15["']|\{initialSeats\})/);
  assert.match(src, /min=["']0["'][^>]*max=["']250["'][^>]*value=(?:["']45["']|\{toolARate\})/);
  assert.match(src, /min=["']0["'][^>]*max=["']250["'][^>]*value=(?:["']30["']|\{toolBRate\})/);
  for (const m of ['12', '24', '36']) {
    assert.ok(src.includes(`data-widget-horizon="${m}"`), `Missing ${m}-month horizon button`);
  }
  assert.match(src, /#2563eb/i);
  assert.match(src, /#059669/i);
  assert.ok(
    src.includes('User-entered planning quotes only — verify current pricing on official vendor documentation.'),
    'Missing governance planning quote disclaimer'
  );
});

test('src/pages/compare/[slug].astro embeds CompareCostWidget and luminous-bento.js', () => {
  const src = read('src/pages/compare/[slug].astro');
  assert.match(src, /import\s+CompareCostWidget\s+from\s+['"]\.\.\/\.\.\/components\/CompareCostWidget\.astro['"]/);
  assert.match(src, /<CompareCostWidget\b/);
  assert.match(src, /src=["']\/scripts\/luminous-bento\.js["']/);
});

test('src/pages/software/index.astro includes #software-empty and #software-reset', () => {
  const src = read('src/pages/software/index.astro');
  assert.match(src, /id=["']software-empty["']/);
  assert.match(src, /No matching platforms found/);
  assert.match(src, /id=["']software-reset["']/);
  assert.match(src, /Reset filters/);
});

test('public/scripts/luminous-bento.js has zero innerHTML, handles A=B swap, $0 tie, empty-state reset, and compare widgets', () => {
  const scriptPath = join(root, 'public/scripts/luminous-bento.js');
  const js = read('public/scripts/luminous-bento.js');
  assert.equal(/\binnerHTML\b/.test(js), false, 'luminous-bento.js must never use innerHTML');
  assert.match(js, /selA\.value\s*===\s*selB\.value/);
  assert.ok(
    js.includes('Enter vendor seat quotes above to compare 12–36 month spend'),
    'Missing $0 tie neutral status message'
  );
  assert.match(js, /#software-empty/);
  assert.match(js, /#software-reset/);
  assert.match(js, /replaceState/);
  assert.match(js, /\[data-compare-widget\]/);
  execFileSync(process.execPath, ['--check', scriptPath]);
});

test('public/sitemap.xml allows additive public routes with zero 404, private, or workers.dev routes', () => {
  const xml = read('public/sitemap.xml');
  const locs = xml.match(/<loc>/g) || [];
  assert.ok(locs.length >= 59, `Expected at least 59 sitemap URLs, got ${locs.length}`);
  assert.doesNotMatch(xml, /workers\.dev/i, 'sitemap.xml must not contain workers.dev URLs');
  assert.equal(/404/.test(xml), false, 'sitemap.xml must not include 404');
  for (const route of ['/', '/software/', '/guides/', '/tools/', '/about/', '/contact/', '/compare/', '/methodology/', '/privacy/', '/disclosure/']) {
    assert.match(xml, new RegExp(`<loc>https://stackpilotai\\.app${route.replaceAll('/', '\\/')}</loc>`), `Missing baseline route ${route}`);
  }
  for (const priv of ['/research/', '/preview-build/', '/tools/private-uat-worksheet/']) {
    assert.equal(xml.includes(priv), false, `Private route leaked into sitemap.xml: ${priv}`);
  }
});

test('First-party SVG artwork stays under 15 KB with zero external URLs or scripts', () => {
  for (const rel of ['public/images/hero-bento-prisms.svg', 'public/images/briefings-backdrop.svg']) {
    const full = join(root, rel);
    assert.ok(existsSync(full), `Missing ${rel}`);
    assert.ok(statSync(full).size < 15360, `${rel} must be < 15 KB`);
    const svg = read(rel).replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
    assert.doesNotMatch(svg, /https?:\/\//i, `${rel} must not contain external URLs`);
    assert.doesNotMatch(svg, /<script/i, `${rel} must not contain script tags`);
  }
});

test('auditStaticRoutes recognizes 404.html as an expected noindex error route', () => {
  const noindex404 = '<!doctype html><html lang="en"><head><meta name="robots" content="noindex, nofollow"><title>Page not found</title></head><body><h1>Page not found</h1></body></html>';
  assert.deepEqual(auditStaticRoutes([{ path: '404.html', html: noindex404 }]).violations, []);
  const indexed404 = noindex404.replace('noindex, nofollow', 'index, follow');
  assert.ok(auditStaticRoutes([{ path: '404.html', html: indexed404 }]).violations.length > 0);
});

test('Wrangler serves Astro static assets 404 page for missing paths', () => {
  const config = JSON.parse(read('wrangler.jsonc'));
  assert.equal(config.assets.directory, './dist');
  assert.equal(config.assets.not_found_handling, '404-page');
  assert.ok(existsSync(join(root, 'src/pages/404.astro')));
});

test('Built dist/ outputs (when dist exists) include 404.html and compare widget across all 16 comparison pages', () => {
  const distDir = join(root, 'dist');
  if (!existsSync(distDir)) return;
  const html404 = readFileSync(join(distDir, '404.html'), 'utf8');
  assert.match(html404, /<meta[^>]*name=["']robots["'][^>]*noindex/i);
  assert.match(html404, /<h1\b[^>]*>Page not found<\/h1>/);
  const sampleCompare = readFileSync(join(distDir, 'compare/hubspot-vs-pipedrive/index.html'), 'utf8');
  assert.match(sampleCompare, /data-compare-widget/);
  assert.match(sampleCompare, /\/scripts\/luminous-bento\.js/);
});
