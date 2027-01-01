import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import products from '../data/products.json' with { type: 'json' };
import { canonicalUrl } from './site-origin.mjs';
import { validateAgentBuyerGuides } from './agent-buyer-guides.mjs';
import { getExtendedProducts, getExtendedComparisons } from './extended-catalog.mjs';
import rawGuidesData from '../data/agent-buyer-guides.json' with { type: 'json' };
import rawVerifiedFacts from '../data/verified-vendor-facts.json' with { type: 'json' };

export const BASE_PUBLIC_ROUTES = Object.freeze([
  '/',
  '/audit/',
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
  ...getExtendedComparisons().map(c => `/compare/${c.slug}/`),
  ...getExtendedProducts().map(p => `/software/${p.id}/`),
  '/methodology/',
  '/partners/',
  '/privacy/',
  '/terms/',
  '/disclosure/',
  '/guides/saas-total-cost-of-ownership/',
  '/guides/crm-migration-checklist/',
  '/guides/hosting-migration-checklist/',
  '/tools/requirements-checklist/',
  '/tools/software-cost-calculator/',
  '/tools/crm-seat-audit/',
  '/tools/crm-migration-readiness/',
  '/tools/hosting-cutover-gates/',
  '/tools/backup-restore-drill/',
  '/tools/hosting-hidden-costs/',
  '/tools/seo-audit-scope/',
  '/tools/ai-stack-advisor/'
]);

const DEFAULT_SITEMAP_LASTMOD = '2026-12-18';

export function getPublicSitemapRoutes(guidesData = rawGuidesData) {
  const validated = validateAgentBuyerGuides(guidesData, rawVerifiedFacts, { today: '9999-12-31' });
  const guideRoutes = validated.guides.map(g => `/guides/${g.slug}/`);
  return [...BASE_PUBLIC_ROUTES, ...guideRoutes];
}

export function resolveGuideLastmod(guide, fallback = DEFAULT_SITEMAP_LASTMOD) {
  const rawDate = guide?.publishedAt || guide?.generatedAt;
  return typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawDate)
    ? rawDate.slice(0, 10)
    : fallback;
}

export function buildSitemapXml(guidesData = rawGuidesData, { lastmod = DEFAULT_SITEMAP_LASTMOD } = {}) {
  const validated = validateAgentBuyerGuides(guidesData, rawVerifiedFacts, { today: '9999-12-31' });
  const guideLastmodByRoute = new Map(
    validated.guides.map(g => [`/guides/${g.slug}/`, resolveGuideLastmod(g, lastmod)])
  );
  const allRoutes = [...BASE_PUBLIC_ROUTES, ...validated.guides.map(g => `/guides/${g.slug}/`)];
  const urlLines = allRoutes.map(route => {
    const mod = guideLastmodByRoute.get(route) || lastmod;
    return `  <url><loc>${canonicalUrl(route)}</loc><lastmod>${mod}</lastmod></url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urlLines,
    '</urlset>',
    ''
  ].join('\n');
}

export function syncPublicSitemap(rootDir, { lastmod } = {}) {
  const guidesPath = join(rootDir, 'src', 'data', 'agent-buyer-guides.json');
  const guidesData = JSON.parse(readFileSync(guidesPath, 'utf8'));
  const xml = buildSitemapXml(guidesData, lastmod ? { lastmod } : undefined);
  const sitemapPath = join(rootDir, 'public', 'sitemap.xml');
  writeFileSync(sitemapPath, xml, 'utf8');
  return sitemapPath;
}
