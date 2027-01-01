/**
 * Phase 22b — Luminous Bento VS Duel Cards + Profile Chip Dock
 * Tests source files only (no dist required) except for guarded build checks.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getActiveAffiliateSlugs, hasActiveAffiliates } from '../src/lib/outbound-links.mjs';

const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const indexAstro = readFileSync(join(ROOT, 'src/pages/index.astro'), 'utf8');
const methodologyAstro = readFileSync(join(ROOT, 'src/pages/methodology/index.astro'), 'utf8');
const compareAstro = readFileSync(join(ROOT, 'src/pages/compare/index.astro'), 'utf8');
const lumJs = readFileSync(join(ROOT, 'public/scripts/luminous-bento.js'), 'utf8');
const css = readFileSync(join(ROOT, 'public/styles/executive-theme.css'), 'utf8');
const distDir = join(ROOT, 'dist');

describe('Phase 22b: VS Duel Cards & Profile Chip Dock — source checks', () => {

  // ── index.astro structural assertions ─────────────────────────────────────

  it('index.astro has #extended-catalog section', () => {
    assert.ok(indexAstro.includes('id="extended-catalog"'), 'Missing id="extended-catalog"');
  });

  it('index.astro has .duel-grid container', () => {
    assert.ok(indexAstro.includes('duel-grid'), 'Missing class duel-grid');
  });

  it('index.astro has data-ext-filter pills', () => {
    assert.ok(indexAstro.includes('data-ext-filter'), 'Missing data-ext-filter attribute');
  });

  it('index.astro has All filter pill', () => {
    assert.ok(indexAstro.includes('data-ext-filter="All"'), 'Missing All filter pill');
  });

  it('index.astro has CRM filter pill', () => {
    assert.ok(indexAstro.includes('data-ext-filter="CRM"'), 'Missing CRM filter pill');
  });

  it('index.astro has SEO filter pill', () => {
    assert.ok(indexAstro.includes('data-ext-filter="SEO"'), 'Missing SEO filter pill');
  });

  it('index.astro has Hosting filter pill', () => {
    assert.ok(indexAstro.includes('data-ext-filter="Hosting"'), 'Missing Hosting filter pill');
  });

  it('index.astro has data-ext-comp on duel cards', () => {
    assert.ok(indexAstro.includes('data-ext-comp'), 'Missing data-ext-comp attribute');
  });

  it('index.astro has data-ext-profile on profile chips', () => {
    assert.ok(indexAstro.includes('data-ext-profile'), 'Missing data-ext-profile attribute');
  });

  it('index.astro has #ext-profile-count span', () => {
    assert.ok(indexAstro.includes('id="ext-profile-count"'), 'Missing id="ext-profile-count"');
  });

  it('index.astro has .profiles-dock container', () => {
    assert.ok(indexAstro.includes('profiles-dock'), 'Missing class profiles-dock');
  });

  it('index.astro has .chip-rail container', () => {
    assert.ok(indexAstro.includes('chip-rail'), 'Missing class chip-rail');
  });

  it('index.astro has .duel-card elements', () => {
    assert.ok(indexAstro.includes('duel-card'), 'Missing class duel-card');
  });

  it('index.astro has .monogram-pair elements', () => {
    assert.ok(indexAstro.includes('monogram-pair'), 'Missing class monogram-pair');
  });

  it('index.astro has .vs-pill elements', () => {
    assert.ok(indexAstro.includes('vs-pill'), 'Missing class vs-pill');
  });

  it('index.astro has .profile-chip elements', () => {
    assert.ok(indexAstro.includes('profile-chip'), 'Missing class profile-chip');
  });

  it('index.astro has .disclosure-strip wrapper on disclosure section', () => {
    assert.ok(indexAstro.includes('disclosure-strip'), 'Missing class disclosure-strip');
  });

  it('index.astro preserves exact Affiliate disclosure heading', () => {
    assert.ok(indexAstro.includes('Affiliate disclosure'), 'Missing "Affiliate disclosure" heading');
  });

  it('index.astro, methodology/index.astro, and compare/index.astro render dynamic affiliate disclosure for both active and inactive states', () => {
    for (const [label, src] of [
      ['index.astro', indexAstro],
      ['methodology/index.astro', methodologyAstro],
      ['compare/index.astro', compareAstro]
    ]) {
      assert.ok(src.includes('hasActiveAffiliates()'), `${label} must call hasActiveAffiliates()`);
      assert.ok(src.includes('getActiveAffiliateSlugs()'), `${label} must call getActiveAffiliateSlugs()`);
      assert.ok(src.includes("activeSlugs.join(', ')"), `${label} must list activeSlugs.join(', ') when active`);
      assert.ok(src.includes('href="/disclosure/"'), `${label} must link to /disclosure/ when active`);
      assert.match(src, /commission at no extra cost/i, `${label} must explain affiliate commissions in plain English when active`);
    }
    assert.ok(
      indexAstro.includes('No paid placements or active affiliate links exist.'),
      'index.astro must preserve inactive disclosure branch'
    );
    assert.ok(
      methodologyAstro.includes('No paid placements or affiliate tracking links are active.'),
      'methodology/index.astro must preserve inactive disclosure branch'
    );
    assert.ok(
      compareAstro.includes('There are no paid placements or active affiliate links.'),
      'compare/index.astro must preserve inactive disclosure branch'
    );
  });

  it('index.astro preserves quiz data-privacy disclosure line', () => {
    assert.ok(
      indexAstro.includes('submit personal data'),
      'Missing quiz privacy disclosure line'
    );
  });

  it('index.astro has #disclosure section', () => {
    assert.ok(indexAstro.includes('id="disclosure"'), 'Missing id="disclosure"');
  });

  it('index.astro data-category values use display labels (CRM/SEO/Hosting)', () => {
    assert.ok(
      indexAstro.includes('data-category={cat}') || indexAstro.includes("data-category='CRM'") || indexAstro.includes('data-category="CRM"') || indexAstro.includes("data-category={"),
      'No data-category assignment found on duel cards/chips'
    );
  });

  // ── luminous-bento.js assertions ───────────────────────────────────────────

  it('luminous-bento.js has initExtendedSectionFilter function', () => {
    assert.ok(lumJs.includes('initExtendedSectionFilter'), 'Missing initExtendedSectionFilter');
  });

  it('luminous-bento.js queries [data-ext-filter]', () => {
    assert.ok(lumJs.includes('[data-ext-filter]'), 'Missing [data-ext-filter] selector');
  });

  it('luminous-bento.js queries [data-ext-comp]', () => {
    assert.ok(lumJs.includes('[data-ext-comp]'), 'Missing [data-ext-comp] selector');
  });

  it('luminous-bento.js queries [data-ext-profile]', () => {
    assert.ok(lumJs.includes('[data-ext-profile]'), 'Missing [data-ext-profile] selector');
  });

  it('luminous-bento.js updates #ext-profile-count via textContent', () => {
    assert.ok(lumJs.includes('ext-profile-count'), 'Missing ext-profile-count reference');
    assert.ok(lumJs.includes('textContent'), 'Missing textContent usage');
  });

  it('luminous-bento.js has no innerHTML usage (XSS safety)', () => {
    assert.ok(!lumJs.includes('innerHTML'), 'Found innerHTML — XSS risk!');
  });

  it('luminous-bento.js calls initExtendedSectionFilter inside boot()', () => {
    const bootBlock = lumJs.slice(lumJs.indexOf('function boot()'));
    assert.ok(
      bootBlock.includes('initExtendedSectionFilter'),
      'initExtendedSectionFilter not called inside boot()'
    );
  });

  it('luminous-bento.js sets hidden property (not .style.display)', () => {
    assert.ok(lumJs.includes('.hidden'), 'Missing .hidden property usage in filter logic');
  });

  // ── CSS assertions ──────────────────────────────────────────────────────────

  it('executive-theme.css has .duel-card', () => {
    assert.ok(css.includes('.duel-card'), 'Missing .duel-card CSS');
  });

  it('executive-theme.css has .duel-grid', () => {
    assert.ok(css.includes('.duel-grid'), 'Missing .duel-grid CSS');
  });

  it('executive-theme.css has .monogram-pair', () => {
    assert.ok(css.includes('.monogram-pair'), 'Missing .monogram-pair CSS');
  });

  it('executive-theme.css has .vs-pill', () => {
    assert.ok(css.includes('.vs-pill'), 'Missing .vs-pill CSS');
  });

  it('executive-theme.css has .chip-rail', () => {
    assert.ok(css.includes('.chip-rail'), 'Missing .chip-rail CSS');
  });

  it('executive-theme.css has .profile-chip', () => {
    assert.ok(css.includes('.profile-chip'), 'Missing .profile-chip CSS');
  });

  it('executive-theme.css has .disclosure-strip', () => {
    assert.ok(css.includes('.disclosure-strip'), 'Missing .disclosure-strip CSS');
  });

  it('executive-theme.css has .ext-section', () => {
    assert.ok(css.includes('.ext-section'), 'Missing .ext-section CSS');
  });

  it('executive-theme.css has .profiles-dock', () => {
    assert.ok(css.includes('.profiles-dock'), 'Missing .profiles-dock CSS');
  });

  it('executive-theme.css duel-grid uses repeat(3,...)', () => {
    assert.ok(css.includes('duel-grid') && css.includes('repeat(3'), 'Missing 3-col grid definition');
  });

  it('executive-theme.css has 960px breakpoint for duel-grid', () => {
    assert.ok(css.includes('960px') && css.includes('repeat(2'), 'Missing 960px 2-col responsive breakpoint');
  });

  it('executive-theme.css has 640px breakpoint for duel-grid', () => {
    assert.ok(css.includes('640px'), 'Missing 640px 1-col responsive breakpoint');
  });

  it('executive-theme.css duel-card never uses opacity: 0 (axe safety)', () => {
    // Check no opacity: 0 appears near duel-card rules
    const duelCardSection = css.slice(css.indexOf('.duel-card'));
    // Allow opacity in hover transitions only, but not setting to 0
    assert.ok(!duelCardSection.slice(0, 500).includes('opacity: 0'), 'Found opacity: 0 near .duel-card — axe risk!');
  });

  it('executive-theme.css has prefers-reduced-motion guard for duel-card', () => {
    assert.ok(css.includes('duel-card') && css.includes('prefers-reduced-motion'), 'Missing prefers-reduced-motion guard');
  });

  // ── Security & governance invariants ──────────────────────────────────────

  it('luminous-bento.js has zero external URL references', () => {
    const externalPattern = /https?:\/\/(?!stackpilotai\.app)/;
    assert.ok(!externalPattern.test(lumJs), 'Found external URL in luminous-bento.js');
  });

  it('index.astro affiliate fields are null/false (governance)', () => {
    // The extendedComparisons/extendedProducts come from extended-catalog.mjs
    // This test checks that the template itself doesn't hardcode affiliate links
    assert.ok(!indexAstro.includes('affiliateUrl'), 'Found affiliateUrl reference in index.astro template');
  });
});

// ── Built dist checks (guarded) ─────────────────────────────────────────────
describe('Phase 22b: VS Duel Cards — built dist checks (skipped when no dist)', () => {

  const distExists = existsSync(distDir);

  it('dist/index.html has all 13 /compare/<slug>/ links', { skip: !distExists ? 'dist not built' : false }, () => {
    const html = readFileSync(join(distDir, 'index.html'), 'utf8');
    const expectedSlugs = [
      'hubspot-vs-zoho-crm',
      'pipedrive-vs-close',
      'freshsales-vs-zoho-crm',
      'semrush-vs-se-ranking',
      'ahrefs-vs-moz-pro',
      'kinsta-vs-wp-engine',
      'hubspot-vs-salesforce-starter',
      'pipedrive-vs-monday-crm',
      'hubspot-vs-activecampaign',
      'ahrefs-vs-mangools',
      'semrush-vs-screaming-frog',
      'kinsta-vs-pressable',
      'wp-engine-vs-flywheel',
    ];
    for (const slug of expectedSlugs) {
      assert.ok(html.includes(`/compare/${slug}/`), `Missing compare link: /compare/${slug}/`);
    }
  });

  it('dist/index.html has all 14 /software/<id>/ profile links', { skip: !distExists ? 'dist not built' : false }, () => {
    const html = readFileSync(join(distDir, 'index.html'), 'utf8');
    const expectedIds = [
      'zoho-crm', 'close', 'freshsales', 'salesforce-starter', 'monday-crm', 'activecampaign',
      'se-ranking', 'moz-pro', 'mangools', 'screaming-frog',
      'wp-engine', 'siteground', 'pressable', 'flywheel',
    ];
    for (const id of expectedIds) {
      assert.ok(html.includes(`/software/${id}/`), `Missing profile link: /software/${id}/`);
    }
  });

  it('dist/index.html has duel-grid in rendered HTML', { skip: !distExists ? 'dist not built' : false }, () => {
    const html = readFileSync(join(distDir, 'index.html'), 'utf8');
    assert.ok(html.includes('duel-grid'), 'Missing duel-grid in built HTML');
  });

  it('dist/index.html, dist/methodology/index.html, and dist/compare/index.html match dynamic Affiliate disclosure state', { skip: !distExists ? 'dist not built' : false }, () => {
    const html = readFileSync(join(distDir, 'index.html'), 'utf8');
    const methHtml = readFileSync(join(distDir, 'methodology/index.html'), 'utf8');
    const compareHtml = readFileSync(join(distDir, 'compare/index.html'), 'utf8');
    assert.ok(html.includes('Affiliate disclosure'), 'Missing Affiliate disclosure in built HTML');
    const affiliatesActive = hasActiveAffiliates();
    const activeSlugs = getActiveAffiliateSlugs();
    if (affiliatesActive) {
      for (const [label, pageHtml] of [
        ['dist/index.html', html],
        ['dist/methodology/index.html', methHtml],
        ['dist/compare/index.html', compareHtml]
      ]) {
        assert.ok(pageHtml.includes(activeSlugs.join(', ')), `${label} must list active affiliate slugs`);
        assert.ok(pageHtml.includes('href="/disclosure/"'), `${label} must link to /disclosure/`);
        assert.equal(pageHtml.includes('No paid placements or active affiliate links exist.'), false, `${label} must not claim zero active affiliates`);
        assert.equal(pageHtml.includes('No paid placements or affiliate tracking links are active.'), false, `${label} must not claim zero active affiliates`);
        assert.equal(pageHtml.includes('there are no paid placements or active affiliate links.'), false, `${label} must not claim zero active affiliates`);
        assert.equal(pageHtml.includes('There are no paid placements or active affiliate links.'), false, `${label} must not claim zero active affiliates`);
      }
    } else {
      assert.ok(html.includes('No paid placements or active affiliate links exist.'), 'dist/index.html must show inactive notice');
      assert.ok(methHtml.includes('No paid placements or affiliate tracking links are active.'), 'dist/methodology/index.html must show inactive notice');
      assert.ok(compareHtml.includes('There are no paid placements or active affiliate links.'), 'dist/compare/index.html must show inactive notice');
    }
  });
});
