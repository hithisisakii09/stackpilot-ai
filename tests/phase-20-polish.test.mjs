import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

const REQUIRED_BASELINE_SITEMAP_ROUTES = [
  '/', '/software/', '/guides/', '/tools/', '/about/', '/contact/', '/compare/',
  '/compare/hubspot-vs-pipedrive/', '/compare/semrush-vs-ahrefs/',
  '/compare/kinsta-vs-cloudways/', '/methodology/', '/privacy/', '/disclosure/'
];

function assertPublicSitemapPolicy(xml, label) {
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  assert.ok(urls.length >= 59, `Expected at least 59 ${label} URLs, got ${urls.length}`);
  assert.ok(urls.every(url => url.startsWith('https://stackpilotai.app/')), `${label} URLs must use stackpilotai.app`);
  assert.ok(urls.every(url => !/workers\.dev/i.test(url)), `${label} must not include workers.dev URLs`);
  for (const route of REQUIRED_BASELINE_SITEMAP_ROUTES) {
    assert.ok(urls.includes(`https://stackpilotai.app${route}`), `${label} is missing baseline route ${route}`);
  }
  for (const route of ['/tools/private-uat-worksheet/', '/preview-build/', '/research/']) {
    assert.ok(!urls.some(url => url.endsWith(route)), `${label} must not include private route ${route}`);
  }
}

test('hub pages /software/, /guides/, /tools/ exist as Astro files', () => {
  assert.ok(existsSync(join(root, 'src/pages/software/index.astro')));
  assert.ok(existsSync(join(root, 'src/pages/guides/index.astro')));
  assert.ok(existsSync(join(root, 'src/pages/tools/index.astro')));
});

test('/about/ and /contact/ pages exist', () => {
  assert.ok(existsSync(join(root, 'src/pages/about.astro')));
  assert.ok(existsSync(join(root, 'src/pages/contact.astro')));
});

test('public/sitemap.xml keeps baseline routes and allows additive public routes only', () => {
  const sm = readFileSync(join(root, 'public/sitemap.xml'), 'utf8');
  assertPublicSitemapPolicy(sm, 'sitemap.xml');
});

test('public/favicon.svg and public/og-default.png exist in static assets', () => {
  assert.ok(existsSync(join(root, 'public/favicon.svg')));
  assert.ok(existsSync(join(root, 'public/og-default.png')));
});

test('SocialMeta component and homepage preserve favicon, OG meta, and GSC verification tag', () => {
  const socialMeta = readFileSync(join(root, 'src/components/SocialMeta.astro'), 'utf8');
  assert.match(socialMeta, /rel="icon"/, 'SocialMeta must include favicon link');
  assert.match(socialMeta, /property="og:image"/, 'SocialMeta must include og:image');
  assert.match(socialMeta, /og-default\.png/, 'SocialMeta must reference og-default.png');
  assert.match(socialMeta, /twitter:card/, 'SocialMeta must include twitter:card');

  const homeSrc = readFileSync(join(root, 'src/pages/index.astro'), 'utf8');
  assert.match(homeSrc, /<SocialMeta\b/, 'index.astro must render SocialMeta');
  assert.match(homeSrc, /pB9qm1NBbX7Las9rVBe0mFhFd_OqXAL4q-oQ5PUyYWM/, 'GSC tag must be preserved in index.astro');
});

test('src/pages/contact.astro contains hello@stackpilotai.app', () => {
  const contactSrc = readFileSync(join(root, 'src/pages/contact.astro'), 'utf8');
  assert.match(contactSrc, /hello@stackpilotai\.app/, 'contact page must list hello@stackpilotai.app');
});

test('public navigation and footer components do not expose private routes', () => {
  const nav = readFileSync(join(root, 'src/components/PublicNav.astro'), 'utf8');
  const footer = readFileSync(join(root, 'src/components/PublicFooter.astro'), 'utf8');
  for (const priv of ['/research/', '/preview-build/', '/tools/private-uat-worksheet/']) {
    assert.ok(!nav.includes(priv), `PublicNav must not link to ${priv}`);
    assert.ok(!footer.includes(priv), `PublicFooter must not link to ${priv}`);
  }
  assert.match(footer, /hello@stackpilotai\.app/, 'PublicFooter must include hello@stackpilotai.app');
});

test('footer and About page link to the official YouTube channel safely', () => {
  const footer = readFileSync(join(root, 'src/components/PublicFooter.astro'), 'utf8');
  const about = readFileSync(join(root, 'src/pages/about.astro'), 'utf8');
  const channelLink = /<a href="https:\/\/www\.youtube\.com\/@StackpilotAI" target="_blank" rel="noopener noreferrer">YouTube \(@StackpilotAI\)<\/a>/;

  assert.equal((footer.match(/<div class="footer-col">/g) || []).length, 3, 'Footer must retain its three-column structure');
  assert.match(footer, channelLink, 'Footer must link to the official YouTube channel with safe external-link attributes');
  for (const href of ['/privacy/', '/disclosure/']) {
    assert.ok(footer.includes(`href="${href}"`), `Footer must retain ${href}`);
  }
  assert.match(footer, /href="mailto:hello@stackpilotai\.app"/, 'Footer must retain the hello@stackpilotai.app link');
  for (const priv of ['/research/', '/preview-build/', '/tools/private-uat-worksheet/']) {
    assert.ok(!footer.includes(priv), `Footer must not link to private route ${priv}`);
  }

  assert.match(about, /official StackPilot AI YouTube channel/i, 'About page must explain the channel reference');
  assert.match(about, channelLink, 'About page must link to the official channel with safe external-link attributes');
  assert.doesNotMatch(footer, /<script\b|\binnerHTML\b/i);
  assert.doesNotMatch(about, /<script\b|\binnerHTML\b/i);
});

test('public/robots.txt disallows 3 private routes and sitemap points to stackpilotai.app', () => {
  const robots = readFileSync(join(root, 'public/robots.txt'), 'utf8');
  assert.match(robots, /Disallow: \/tools\/private-uat-worksheet\//);
  assert.match(robots, /Disallow: \/preview-build\//);
  assert.match(robots, /Disallow: \/research\//);
  assert.match(robots, /Sitemap: https:\/\/stackpilotai\.app\/sitemap\.xml/);
});

test('built dist/ output (when present) preserves sitemap, assets, OG meta, and contact email', () => {
  if (!existsSync(join(root, 'dist/index.html'))) {
    return;
  }
  assert.ok(existsSync(join(root, 'dist/favicon.svg')));
  assert.ok(existsSync(join(root, 'dist/og-default.png')));

  const sm = readFileSync(join(root, 'dist/sitemap.xml'), 'utf8');
  assertPublicSitemapPolicy(sm, 'dist/sitemap.xml');

  const indexHtml = readFileSync(join(root, 'dist/index.html'), 'utf8');
  assert.match(indexHtml, /rel="icon"/);
  assert.match(indexHtml, /https:\/\/stackpilotai\.app\/og-default\.png/);
  assert.match(indexHtml, /pB9qm1NBbX7Las9rVBe0mFhFd_OqXAL4q-oQ5PUyYWM/);
  assert.match(indexHtml, /href="https:\/\/www\.youtube\.com\/@StackpilotAI"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);

  const aboutHtml = readFileSync(join(root, 'dist/about/index.html'), 'utf8');
  assert.match(aboutHtml, /official StackPilot AI YouTube channel/i);
  assert.match(aboutHtml, /href="https:\/\/www\.youtube\.com\/@StackpilotAI"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);

  const contactHtml = readFileSync(join(root, 'dist/contact/index.html'), 'utf8');
  assert.match(contactHtml, /hello@stackpilotai\.app/);
});
