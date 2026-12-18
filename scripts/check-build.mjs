import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { SITE_ORIGIN, canonicalUrl } from '../src/lib/site-origin.mjs';

const products = JSON.parse(readFileSync(new URL('../src/data/products.json', import.meta.url), 'utf8'));
const agentGuides = JSON.parse(readFileSync(new URL('../src/data/agent-buyer-guides.json', import.meta.url), 'utf8')).guides;
const pages = [
  'index.html',
  'software/index.html',
  'guides/index.html',
  'tools/index.html',
  'about/index.html',
  'contact/index.html',
  'compare/index.html',
  'methodology/index.html',
  'privacy/index.html',
  'disclosure/index.html',
  'research/index.html',
  'preview-build/index.html',
  'tools/requirements-checklist/index.html',
  'tools/software-cost-calculator/index.html',
  'tools/crm-seat-audit/index.html',
  'tools/crm-migration-readiness/index.html',
  'tools/hosting-cutover-gates/index.html',
  'tools/backup-restore-drill/index.html',
  'tools/hosting-hidden-costs/index.html',
  'tools/seo-audit-scope/index.html',
  'tools/private-uat-worksheet/index.html',
  'guides/saas-total-cost-of-ownership/index.html',
  'guides/crm-migration-checklist/index.html',
  'guides/hosting-migration-checklist/index.html',
  'compare/hubspot-vs-pipedrive/index.html',
  'compare/semrush-vs-ahrefs/index.html',
  'compare/kinsta-vs-cloudways/index.html',
  ...products.map(p => `software/${p.id}/index.html`),
  ...agentGuides.map(g => `guides/${g.slug}/index.html`)
];
const privateRoutes = new Set([
  'research/index.html',
  'preview-build/index.html',
  'tools/private-uat-worksheet/index.html'
]);
for (const page of pages) {
  const path = join('dist', page);
  assert.ok(existsSync(path), `Missing built route: ${path}`);
  const html = readFileSync(path, 'utf8');
  if (privateRoutes.has(page)) {
    assert.match(html, /<meta[^>]*name=["']robots["'][^>]*noindex/i, `Private route non-indexing protection missing: ${page}`);
  } else {
    assert.match(html, /<meta[^>]*name=["']robots["'][^>]*\bindex\b/i, `Public route missing index directive: ${page}`);
    assert.doesNotMatch(html, /<meta[^>]*name=["']robots["'][^>]*noindex/i, `Public route unexpectedly has noindex: ${page}`);
    const routePath = page === 'index.html' ? '/' : '/' + page.replace(/index\.html$/, '');
    const expectedCanonical = canonicalUrl(routePath);
    assert.ok(html.includes(`<link rel="canonical" href="${expectedCanonical}"`) || html.includes(`<link rel="canonical" href=${expectedCanonical}`),
      `Public route missing matching canonical tag (${expectedCanonical}): ${page}`);
    assert.doesNotMatch(html, /stackpilot\.invalid/i, `Placeholder origin found in built HTML: ${page}`);
  }
  assert.match(html, /StackPilot AI/, `Brand missing: ${page}`);
}
const home = readFileSync('dist/index.html', 'utf8');
assert.match(home, /\/compare\//);
assert.match(home, /\/compare\/hubspot-vs-pipedrive\//);
assert.match(home, /\/software\/hubspot\//);
assert.match(home, /\/methodology\//);
assert.match(home, /Affiliate disclosure/);
assert.match(home, /\/tools\/requirements-checklist\//);
assert.match(home, /\/tools\/software-cost-calculator\//);
assert.match(home, /\/tools\/crm-seat-audit\//, 'Homepage must link to private CRM seat audit');
assert.match(home, /Audit your paid CRM seats/, 'Homepage must make CRM seat audit discoverable');
assert.match(home, /\/guides\/saas-total-cost-of-ownership\//);
assert.match(home, /\/guides\/crm-migration-checklist\//);
assert.match(home, /\/guides\/hosting-migration-checklist\//);
const worksheet = readFileSync('dist/tools/requirements-checklist/index.html','utf8');
assert.match(worksheet,/No vendor scoring, affiliate links, accounts, or worksheet submission/);
assert.match(worksheet,/Cloudflare edge services may process request metadata/);
assert.doesNotMatch(worksheet,/Netlify Web Analytics/);
assert.doesNotMatch(worksheet,/No vendor scoring, referral links, accounts, analytics, or server submission/);
const compare = readFileSync('dist/compare/index.html', 'utf8');
for (const product of products) assert.ok(compare.includes(product.name), `Compare page omits ${product.name}`);
assert.match(compare, /\/compare\/hubspot-vs-pipedrive\//);
console.log(`Static route smoke passed for ${pages.length} pages`);

assert.ok(existsSync('dist/robots.txt'), 'robots.txt missing');
const robotsTxt = readFileSync('dist/robots.txt', 'utf8');
assert.match(robotsTxt, /^Allow:\s*\/$/m, 'Public buyer routes must be allowed in robots.txt');
assert.doesNotMatch(robotsTxt, /^Disallow:\s*\/$/m, 'Wildcard Disallow: / must be removed for public launch');
assert.match(robotsTxt, /^Disallow:\s*\/tools\/private-uat-worksheet\/$/m);
assert.match(robotsTxt, /^Disallow:\s*\/preview-build\/$/m);
assert.match(robotsTxt, /^Disallow:\s*\/research\/$/m);
assert.match(robotsTxt, new RegExp(`^Sitemap:\\s*${SITE_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml$`, 'm'));
assert.ok(existsSync('dist/sitemap.xml'), 'dist/sitemap.xml missing');
const sitemapXml = readFileSync('dist/sitemap.xml', 'utf8');
const sitemapUrlEntries = [...sitemapXml.matchAll(/<url>([\s\S]*?)<\/url>/g)];
assert.ok(sitemapUrlEntries.length > 0, 'sitemap.xml must contain <url> entries');
for (const entry of sitemapUrlEntries) {
  assert.match(entry[1], /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/, 'Every sitemap <url> must include a YYYY-MM-DD <lastmod>');
}
for (const page of pages) {
  const routePath = page === 'index.html' ? '/' : '/' + page.replace(/index\.html$/, '');
  const loc = `<loc>${canonicalUrl(routePath)}</loc>`;
  if (privateRoutes.has(page)) {
    assert.equal(sitemapXml.includes(loc), false, `Private route leaked into sitemap.xml: ${routePath}`);
  } else {
    assert.equal(sitemapXml.includes(loc), true, `Public route missing from sitemap.xml: ${routePath}`);
  }
}
// vercel.json has been removed; headers enforcement is via dist/_headers (Netlify) and robots.txt only.
const research = readFileSync('dist/research/index.html', 'utf8');
for (const product of products) assert.ok(research.includes(product.name), `Research workbench omits ${product.name}`);
assert.match(research, /No product claims or pricing have been editorially approved/);

assert.ok(existsSync('dist/_headers'), 'Hosting-platform headers file missing from published assets');
const staticHeaders = readFileSync('dist/_headers','utf8');
assert.match(staticHeaders, /Content-Security-Policy:/i, 'CSP header missing');
assert.match(staticHeaders, /X-Robots-Tag:\s*noindex,\s*nofollow,\s*noarchive/i,
  'Private-route non-indexing header missing');
assert.match(staticHeaders, /X-Content-Type-Options:\s*nosniff/i,
  'Static hosting content-type safeguard missing');

const costCalculator = readFileSync('dist/tools/software-cost-calculator/index.html','utf8');
assert.match(costCalculator,/We do not supply or verify the prices/);
assert.match(costCalculator,/All calculations happen locally in your browser/);
assert.match(costCalculator,/Cloudflare edge services may process request metadata/);
assert.doesNotMatch(costCalculator,/Netlify Web Analytics/);
assert.doesNotMatch(costCalculator,/No product endorsements, affiliate links, signups, account data, cookies, or tracking/);
assert.match(costCalculator,/currency exchange/);

const tcoGuide=readFileSync('dist/guides/saas-total-cost-of-ownership/index.html','utf8');
assert.match(tcoGuide,/SaaS total cost of ownership/);
assert.match(tcoGuide,/hypothetical/i);
assert.match(tcoGuide,/USD 1000\.00/);
assert.match(tcoGuide,/USD 936\.00/);
assert.match(tcoGuide,/USD 64\.00/);
assert.match(tcoGuide,/\/tools\/software-cost-calculator\//);

const seatAudit = readFileSync('dist/tools/crm-seat-audit/index.html','utf8');
assert.match(seatAudit,/CRM paid-seat audit/);
assert.match(seatAudit,/Vacant seats do not automatically mean refunds or savings/);
assert.match(seatAudit,/not submitted to StackPilot/);

assert.ok(existsSync('dist/favicon.svg'), 'dist/favicon.svg missing');
assert.ok(existsSync('dist/og-default.png'), 'dist/og-default.png missing');
assert.match(home, /rel="icon"/, 'dist/index.html missing favicon link');
assert.match(home, /property="og:image"/, 'dist/index.html missing og:image');
assert.match(home, /https:\/\/stackpilotai\.app\/og-default\.png/, 'dist/index.html og:image must point to stackpilotai.app/og-default.png');
assert.match(home, /twitter:card/, 'dist/index.html missing twitter:card');
assert.match(home, /pB9qm1NBbX7Las9rVBe0mFhFd_OqXAL4q-oQ5PUyYWM/, 'dist/index.html missing GSC tag');
const contactPage = readFileSync('dist/contact/index.html', 'utf8');
assert.match(contactPage, /hello@stackpilotai\.app/, 'dist/contact/index.html missing hello@stackpilotai.app');

assert.match(home, /<img\b[^>]*src="\/images\/hero-bento-prisms\.svg"/, 'dist/index.html missing hero-bento-prisms.svg <img>');
assert.match(home, /<svg\b/, 'dist/index.html missing inline <svg>');
assert.match(home, /\/scripts\/luminous-bento\.js/, 'dist/index.html missing /scripts/luminous-bento.js');
