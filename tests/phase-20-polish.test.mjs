import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

test('hub pages /software/, /guides/, /tools/ exist as Astro files', () => {
  assert.ok(existsSync(join(root, 'src/pages/software/index.astro')));
  assert.ok(existsSync(join(root, 'src/pages/guides/index.astro')));
  assert.ok(existsSync(join(root, 'src/pages/tools/index.astro')));
});

test('/about/ and /contact/ pages exist', () => {
  assert.ok(existsSync(join(root, 'src/pages/about.astro')));
  assert.ok(existsSync(join(root, 'src/pages/contact.astro')));
});

test('public/sitemap.xml contains exactly 59 public stackpilotai.app URLs and 0 private routes', () => {
  const sm = readFileSync(join(root, 'public/sitemap.xml'), 'utf8');
  const urls = [...sm.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  assert.equal(urls.length, 59, `Expected 59 sitemap URLs, got ${urls.length}`);
  assert.ok(urls.every(u => u.startsWith('https://stackpilotai.app/')), 'All URLs must be stackpilotai.app');
  assert.ok(!sm.includes('/tools/private-uat-worksheet/'), 'private-uat-worksheet must not be in sitemap');
  assert.ok(!sm.includes('/preview-build/'), 'preview-build must not be in sitemap');
  assert.ok(!sm.includes('/research/'), 'research must not be in sitemap');
  for (const route of ['/software/', '/guides/', '/tools/', '/about/', '/contact/']) {
    assert.ok(sm.includes(`https://stackpilotai.app${route}`), `${route} must be in sitemap`);
  }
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
  const urls = [...sm.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  assert.equal(urls.length, 59, `Expected 59 dist/sitemap.xml URLs, got ${urls.length}`);

  const indexHtml = readFileSync(join(root, 'dist/index.html'), 'utf8');
  assert.match(indexHtml, /rel="icon"/);
  assert.match(indexHtml, /https:\/\/stackpilotai\.app\/og-default\.png/);
  assert.match(indexHtml, /pB9qm1NBbX7Las9rVBe0mFhFd_OqXAL4q-oQ5PUyYWM/);

  const contactHtml = readFileSync(join(root, 'dist/contact/index.html'), 'utf8');
  assert.match(contactHtml, /hello@stackpilotai\.app/);
});
