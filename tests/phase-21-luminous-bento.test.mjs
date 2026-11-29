import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

test('public/images/ first-party visual assets exist and contain zero external URLs', () => {
  const heroSvg = join(root, 'public/images/hero-bento-prisms.svg');
  const briefSvg = join(root, 'public/images/briefings-backdrop.svg');
  assert.ok(existsSync(heroSvg), 'hero-bento-prisms.svg must exist');
  assert.ok(existsSync(briefSvg), 'briefings-backdrop.svg must exist');
  for (const file of [heroSvg, briefSvg]) {
    const content = readFileSync(file, 'utf8').replaceAll('http://www.w3.org/2000/svg', '');
    assert.doesNotMatch(content, /https?:\/\//i, `${file} must not contain external URLs`);
    assert.doesNotMatch(content, /<script/i, `${file} must not contain inline scripts`);
  }
});

test('public/scripts/luminous-bento.js passes syntax check and is strictly first-party CSP-clean', () => {
  const scriptPath = join(root, 'public/scripts/luminous-bento.js');
  assert.ok(existsSync(scriptPath), 'luminous-bento.js must exist');
  execFileSync(process.execPath, ['--check', scriptPath]);
  const src = readFileSync(scriptPath, 'utf8');
  assert.doesNotMatch(src, /https?:\/\//i, 'luminous-bento.js must not contain external URLs');
  assert.doesNotMatch(src, /<iframe/i, 'luminous-bento.js must not contain iframe tags');
});

test('src/pages/index.astro includes Luminous Bento hero, Radial Ring Matrix, Briefings lightbox, and zero private nav links', () => {
  const home = readFileSync(join(root, 'src/pages/index.astro'), 'utf8');
  assert.match(home, /class="bento-hero"/);
  assert.match(home, /id="ring-matrix"/);
  assert.match(home, /id="briefing-modal"/);
  assert.match(home, /\/images\/hero-bento-prisms\.svg/);
  assert.match(home, /\/images\/briefings-backdrop\.svg/);
  assert.match(home, /\/scripts\/luminous-bento\.js/);
  assert.match(home, /User-entered planning quotes only/);
  assert.match(home, /\/tools\/crm-seat-audit\//);
  assert.doesNotMatch(home, /<iframe/i);

  const nav = readFileSync(join(root, 'src/components/PublicNav.astro'), 'utf8');
  const footer = readFileSync(join(root, 'src/components/PublicFooter.astro'), 'utf8');
  for (const priv of ['/research/', '/preview-build/', '/tools/private-uat-worksheet/']) {
    assert.ok(!nav.includes(priv), `PublicNav must not link to ${priv}`);
    assert.ok(!footer.includes(priv), `PublicFooter must not link to ${priv}`);
  }
});

test('src/pages/software/index.astro includes live filter controls, monograms, and all 20 tools', () => {
  const sw = readFileSync(join(root, 'src/pages/software/index.astro'), 'utf8');
  assert.match(sw, /id="software-directory"/);
  assert.match(sw, /id="software-search"/);
  assert.match(sw, /data-filter-cat="All"/);
  assert.match(sw, /data-filter-cat=\{cat\}/);
  assert.match(sw, /'CRM'/);
  assert.match(sw, /'SEO'/);
  assert.match(sw, /'Managed Hosting'/);
  assert.match(sw, /sw-monogram/);
  assert.match(sw, /\/scripts\/luminous-bento\.js/);

  const products = JSON.parse(readFileSync(join(root, 'src/data/products.json'), 'utf8'));
  const extended = JSON.parse(readFileSync(join(root, 'src/data/extended-catalog.json'), 'utf8')).products;
  assert.equal(products.length + extended.length, 20);
});

test('built dist/index.html (when present) includes Luminous Bento assets and script', () => {
  const distIndex = join(root, 'dist/index.html');
  if (!existsSync(distIndex)) return;
  const html = readFileSync(distIndex, 'utf8');
  assert.match(html, /<img\b[^>]*src="\/images\/hero-bento-prisms\.svg"/);
  assert.match(html, /<svg\b/);
  assert.match(html, /\/scripts\/luminous-bento\.js/);
  assert.ok(existsSync(join(root, 'dist/images/hero-bento-prisms.svg')));
  assert.ok(existsSync(join(root, 'dist/images/briefings-backdrop.svg')));
  assert.ok(existsSync(join(root, 'dist/scripts/luminous-bento.js')));
});
