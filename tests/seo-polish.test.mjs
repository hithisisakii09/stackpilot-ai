import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE_ORIGIN, canonicalUrl } from '../src/lib/site-origin.mjs';
import { syncPublicSitemap } from '../src/lib/sitemap-sync.mjs';
import { buildSoftwareApplicationSchema, buildBreadcrumbSchema } from '../src/lib/structured-data.mjs';

const products = JSON.parse(readFileSync(new URL('../src/data/products.json', import.meta.url), 'utf8'));
const agentGuides = JSON.parse(readFileSync(new URL('../src/data/agent-buyer-guides.json', import.meta.url), 'utf8')).guides;
const extendedCatalog = JSON.parse(readFileSync(new URL('../src/data/extended-catalog.json', import.meta.url), 'utf8'));

const PUBLIC_ROUTES = [
  '/',
  '/software/',
  '/guides/',
  '/tools/',
  '/about/',
  '/contact/',
  '/compare/',
  '/compare/hubspot-vs-pipedrive/',
  '/compare/semrush-vs-ahrefs/',
  '/compare/kinsta-vs-cloudways/',
  ...products.map(p => `/software/${p.id}/`),
  ...extendedCatalog.comparisons.map(c => `/compare/${c.slug}/`),
  ...extendedCatalog.products.map(p => `/software/${p.id}/`),
  '/methodology/',
  '/privacy/',
  '/disclosure/',
  '/guides/saas-total-cost-of-ownership/',
  '/guides/crm-migration-checklist/',
  '/guides/hosting-migration-checklist/',
  ...agentGuides.map(g => `/guides/${g.slug}/`),
  '/tools/requirements-checklist/',
  '/tools/software-cost-calculator/',
  '/tools/crm-seat-audit/',
  '/tools/crm-migration-readiness/',
  '/tools/hosting-cutover-gates/',
  '/tools/backup-restore-drill/',
  '/tools/hosting-hidden-costs/',
  '/tools/seo-audit-scope/',
  '/tools/ai-stack-advisor/'
];

const PRIVATE_ROUTES = [
  '/tools/private-uat-worksheet/',
  '/preview-build/',
  '/research/'
];

test('JSON-LD generators use live SITE_ORIGIN with zero stackpilot.invalid placeholders', () => {
  assert.equal(SITE_ORIGIN, 'https://stackpilotai.app');
  const hubspot = products.find(p => p.id === 'hubspot');
  const appSchema = buildSoftwareApplicationSchema(hubspot);
  assert.equal(appSchema.url, `${SITE_ORIGIN}/software/hubspot/`);
  assert.doesNotMatch(JSON.stringify(appSchema), /stackpilot\.invalid/i);

  const crumbs = buildBreadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Compare', url: '/compare/' }
  ]);
  assert.equal(crumbs.itemListElement[0].item, `${SITE_ORIGIN}/`);
  assert.equal(crumbs.itemListElement[1].item, `${SITE_ORIGIN}/compare/`);
  assert.doesNotMatch(JSON.stringify(crumbs), /stackpilot\.invalid/i);
});

test('canonicalUrl removes query and fragment and normalizes leading/trailing slashes', () => {
  assert.equal(canonicalUrl('/compare///?a=hubspot#results'), `${SITE_ORIGIN}/compare/`);
  assert.equal(canonicalUrl('guides/crm/?q=pricing'), `${SITE_ORIGIN}/guides/crm/`);
  assert.equal(canonicalUrl('https://stackpilotai.app/tools/?utm_source=x'), `${SITE_ORIGIN}/tools/`);
  assert.equal(canonicalUrl('/'), `${SITE_ORIGIN}/`);
});

test('public/sitemap.xml lists all required public routes and excludes private and workers.dev URLs', () => {
  const expectedCount = 31 + extendedCatalog.products.length + extendedCatalog.comparisons.length + agentGuides.length;
  assert.equal(PUBLIC_ROUTES.length, expectedCount);
  const sitemap = readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.equal(locs.length, expectedCount);
  for (const route of PUBLIC_ROUTES) {
    assert.ok(locs.includes(canonicalUrl(route)), `Missing public route in sitemap.xml: ${route}`);
  }
  for (const route of PRIVATE_ROUTES) {
    assert.equal(locs.includes(canonicalUrl(route)), false, `Private route leaked into sitemap.xml: ${route}`);
  }
  assert.ok(locs.every(url => !/workers\.dev/i.test(url)), 'workers.dev URLs must not appear in sitemap.xml');
  const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
  assert.match(robots, new RegExp(`^Sitemap:\\s*${SITE_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml$`, 'm'));
});

test('all built public pages have matching canonical tags and zero stackpilot.invalid', () => {
  if (!existsSync(new URL('../dist/index.html', import.meta.url))) {
    return;
  }
  for (const route of PUBLIC_ROUTES) {
    const filePath = route === '/' ? '../dist/index.html' : `../dist${route}index.html`;
    const html = readFileSync(new URL(filePath, import.meta.url), 'utf8');
    const expectedHref = canonicalUrl(route);
    const canonicals = [...html.matchAll(/<link\s+rel="canonical"\s+href="([^"]+)"\s*\/?\s*>/gi)];
    assert.equal(canonicals.length, 1, `Expected exactly one canonical tag for ${route}`);
    assert.equal(canonicals[0][1], expectedHref, `Canonical must be strict and self-referencing for ${route}`);
    assert.doesNotMatch(html, /stackpilot\.invalid/i, `Found stackpilot.invalid in ${route}`);
  }
});

test('syncPublicSitemap forwards lastmod for base routes while preserving each guide generatedAt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stackpilot-sitemap-test-'));
  try {
    mkdirSync(join(dir, 'src', 'data'), { recursive: true });
    mkdirSync(join(dir, 'public'), { recursive: true });
    const rawGuides = readFileSync(new URL('../src/data/agent-buyer-guides.json', import.meta.url), 'utf8');
    const guidesData = JSON.parse(rawGuides);
    writeFileSync(join(dir, 'src', 'data', 'agent-buyer-guides.json'), rawGuides, 'utf8');

    const sitemapPath = syncPublicSitemap(dir, { lastmod: '2026-12-20' });
    const xml = readFileSync(sitemapPath, 'utf8');

    assert.match(xml, new RegExp(`<loc>${canonicalUrl('/')}</loc><lastmod>2026-12-20</lastmod>`));
    assert.match(xml, new RegExp(`<loc>${canonicalUrl('/compare/')}</loc><lastmod>2026-12-20</lastmod>`));
    for (const guide of guidesData.guides) {
      const expectedDate = typeof guide.generatedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(guide.generatedAt)
        ? guide.generatedAt.slice(0, 10)
        : '2026-12-20';
      assert.match(
        xml,
        new RegExp(`<loc>${canonicalUrl(`/guides/${guide.slug}/`)}</loc><lastmod>${expectedDate}</lastmod>`),
        `Expected guide ${guide.slug} to preserve generatedAt ${expectedDate}`
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
