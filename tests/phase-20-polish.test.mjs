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

test('dist/sitemap.xml contains exactly 59 public stackpilotai.app URLs and 0 private routes', () => {
  const sm = readFileSync(join(root, 'dist/sitemap.xml'), 'utf8');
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

test('dist/favicon.svg and dist/og-default.png exist in build output', () => {
  assert.ok(existsSync(join(root, 'dist/favicon.svg')));
  assert.ok(existsSync(join(root, 'dist/og-default.png')));
});

test('dist/index.html contains favicon, OG meta, GSC tag', () => {
  const html = readFileSync(join(root, 'dist/index.html'), 'utf8');
  assert.match(html, /rel="icon"/, 'must have favicon link');
  assert.match(html, /property="og:image"/, 'must have og:image');
  assert.match(html, /https:\/\/stackpilotai\.app\/og-default\.png/, 'og:image must point to stackpilotai.app/og-default.png');
  assert.match(html, /pB9qm1NBbX7Las9rVBe0mFhFd_OqXAL4q-oQ5PUyYWM/, 'GSC tag must be preserved');
  assert.match(html, /twitter:card/, 'must have twitter:card meta');
});

test('dist/contact/index.html contains hello@stackpilotai.app', () => {
  const html = readFileSync(join(root, 'dist/contact/index.html'), 'utf8');
  assert.match(html, /hello@stackpilotai\.app/, 'contact page must list hello@stackpilotai.app');
});

test('public navigation component does not expose private routes', () => {
  const nav = readFileSync(join(root, 'src/components/PublicNav.astro'), 'utf8');
  const footer = readFileSync(join(root, 'src/components/PublicFooter.astro'), 'utf8');
  for (const priv of ['/research/', '/preview-build/', '/tools/private-uat-worksheet/']) {
    assert.ok(!nav.includes(priv), `PublicNav must not link to ${priv}`);
    assert.ok(!footer.includes(priv), `PublicFooter must not link to ${priv}`);
  }
});

test('dist/robots.txt disallows 3 private routes and sitemap points to stackpilotai.app', () => {
  const robots = readFileSync(join(root, 'dist/robots.txt'), 'utf8');
  assert.match(robots, /Disallow: \/tools\/private-uat-worksheet\//);
  assert.match(robots, /Disallow: \/preview-build\//);
  assert.match(robots, /Disallow: \/research\//);
  assert.match(robots, /Sitemap: https:\/\/stackpilotai\.app\/sitemap\.xml/);
});
