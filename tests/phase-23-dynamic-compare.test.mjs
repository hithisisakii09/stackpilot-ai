import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const compareAstro = readFileSync(join(ROOT, 'src/pages/compare/index.astro'), 'utf8');
const compareJs = readFileSync(join(ROOT, 'public/scripts/compare-picker.js'), 'utf8');
const softwareAstro = readFileSync(join(ROOT, 'src/pages/software/index.astro'), 'utf8');
const indexAstro = readFileSync(join(ROOT, 'src/pages/index.astro'), 'utf8');
const widgetAstro = readFileSync(join(ROOT, 'src/components/CompareCostWidget.astro'), 'utf8');
const lumJs = readFileSync(join(ROOT, 'public/scripts/luminous-bento.js'), 'utf8');
const css = readFileSync(join(ROOT, 'public/styles/executive-theme.css'), 'utf8');
const distDir = join(ROOT, 'dist');

test('compare-picker.js and luminous-bento.js pass node --check and contain zero innerHTML', () => {
  execFileSync(process.execPath, ['--check', join(ROOT, 'public/scripts/compare-picker.js')]);
  execFileSync(process.execPath, ['--check', join(ROOT, 'public/scripts/luminous-bento.js')]);
  assert.ok(!compareJs.includes('innerHTML'), 'compare-picker.js must not use innerHTML');
  assert.ok(!lumJs.includes('innerHTML'), 'luminous-bento.js must not use innerHTML');
});

test('src/pages/compare/index.astro embeds compare-catalog-data JSON and search placeholder', () => {
  assert.match(compareAstro, /id="compare-catalog-data"/);
  assert.doesNotMatch(compareAstro, /<script[^>]*id="compare-catalog-data"/);
  assert.ok(compareAstro.includes('Filter tools in this category...'), 'Missing search placeholder');
});

test('public/scripts/compare-picker.js supports 20-tool live comparison, duplicate prevention, and deep-dive links', () => {
  assert.ok(compareJs.includes('compare-catalog-data'), 'Must read #compare-catalog-data');
  assert.ok(compareJs.includes('dedupeSelections') || compareJs.includes('preventDuplicate'), 'Must prevent duplicate tool selection across slots');
  assert.ok(compareJs.includes('/software/'), 'Must render /software/<slug>/ profile links');
  assert.ok(compareJs.includes('noopener noreferrer'), 'Must set rel="noopener noreferrer" on vendor links');
  assert.ok(compareJs.includes('View full deep-dive'), 'Must render deep-dive comparison banner when pair matches');
});

test('src/pages/software/index.astro and luminous-bento.js implement Compare Tray', () => {
  assert.ok(softwareAstro.includes('data-compare-pick'), 'Missing data-compare-pick on software cards');
  assert.ok(softwareAstro.includes('data-compare-cat'), 'Missing data-compare-cat on software cards');
  assert.ok(softwareAstro.includes('data-compare-name'), 'Missing data-compare-name on software cards');
  assert.ok(softwareAstro.includes('id="compare-tray"'), 'Missing #compare-tray element');
  assert.ok(lumJs.includes('compare-tray'), 'luminous-bento.js must wire #compare-tray');
  assert.ok(lumJs.includes('data-compare-pick'), 'luminous-bento.js must wire [data-compare-pick]');
});

test('homepage, briefings lightbox, and CompareCostWidget include Phase 23 UX polish', () => {
  assert.ok(indexAstro.includes('ring-dot-a') && indexAstro.includes('ring-dot-b'), 'Missing Radial Matrix legend dots on /');
  assert.ok(widgetAstro.includes('ring-dot-a') && widgetAstro.includes('ring-dot-b'), 'Missing Radial Matrix legend dots in CompareCostWidget');
  assert.ok(indexAstro.includes('60s Brief'), 'Missing play-badge pill on briefing cards');
  assert.ok(indexAstro.includes('id="lb-prev"'), 'Missing Previous button in #briefing-modal');
  assert.ok(indexAstro.includes('data-lb-dot'), 'Missing clickable slide progress dots in #briefing-modal');
  assert.ok(lumJs.includes('lb-prev'), 'luminous-bento.js must wire #lb-prev');
  assert.ok(lumJs.includes('data-lb-dot'), 'luminous-bento.js must wire [data-lb-dot]');
  assert.ok(indexAstro.includes('DUEL_SUBTITLES'), 'Extended VS Duel Cards must use distinct per-slug subtitles');
});

test('executive-theme.css implements Phase 23 visual polish and preserves [hidden]', () => {
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.ok(css.includes('.compare-tray'), 'Missing .compare-tray CSS');
  assert.ok(css.includes('.compare-toggle-btn'), 'Missing .compare-toggle-btn CSS');
  assert.ok(css.includes('-webkit-line-clamp: 3'), 'Missing 3-line card clamp');
  assert.ok(css.includes('.ring-dot-a') && css.includes('.ring-dot-b'), 'Missing .ring-dot legend styles');
  assert.ok(css.includes('.story-play-badge'), 'Missing .story-play-badge CSS');
  assert.ok(css.includes('.lb-dots') && css.includes('.lb-dot'), 'Missing .lb-dots / .lb-dot CSS');
  assert.ok(css.includes('align-items: start'), 'Missing align-items: start on .bento-grid');
  assert.ok(!css.includes('border-top: 2px solid var(--ink-primary)'), 'Clipped dark top-border artifact must be removed');
});

test('built dist/compare/index.html embeds all 20 tools (8 CRM, 6 SEO, 6 Managed Hosting)', () => {
  if (!existsSync(distDir)) return;
  const html = readFileSync(join(distDir, 'compare/index.html'), 'utf8');
  const match = html.match(/<div[^>]*id="compare-catalog-data"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(match, 'compare-catalog-data element missing from built /compare/index.html');
  const decoded = match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#39;', "'");
  const payload = JSON.parse(decoded);
  assert.equal(payload.products.length, 20, 'Expected 20 tools in compare-catalog-data');
  const counts = { CRM: 0, SEO: 0, 'Managed Hosting': 0 };
  for (const p of payload.products) {
    counts[p.category] = (counts[p.category] || 0) + 1;
  }
  assert.deepEqual(counts, { CRM: 8, SEO: 6, 'Managed Hosting': 6 });
  assert.equal(payload.comparisons.length, 16, 'Expected 16 comparison routes in compare-catalog-data');
});

test('compare-picker.js defaults CRM to HubSpot vs Pipedrive while keeping all 8 CRM options alphabetically sorted', () => {
  const makeEl = (tag, initial = {}) => {
    const children = [];
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      value: initial.value ?? '',
      disabled: Boolean(initial.disabled),
      dataset: { ...(initial.dataset ?? {}) },
      selected: false,
      textContent: '',
      children,
      options: children,
      append(...nodes) {
        for (const n of nodes) {
          children.push(n);
          if (tag === 'select' && (n.selected || children.length === 1)) {
            el.value = n.value;
          }
        }
      },
      replaceChildren(...nodes) {
        children.length = 0;
        el.value = '';
        el.append(...nodes);
      },
      addEventListener(type, fn) { listeners.set(type, fn); },
      setAttribute() {}
    };
    return el;
  };
  const payload = JSON.stringify({
    products: [
      { id: 'activecampaign', name: 'ActiveCampaign', category: 'CRM', workflowTags: [] },
      { id: 'close', name: 'Close', category: 'CRM', workflowTags: [] },
      { id: 'freshsales', name: 'Freshsales', category: 'CRM', workflowTags: [] },
      { id: 'hubspot', name: 'HubSpot', category: 'CRM', workflowTags: ['sales'] },
      { id: 'monday-crm', name: 'monday CRM', category: 'CRM', workflowTags: [] },
      { id: 'pipedrive', name: 'Pipedrive', category: 'CRM', workflowTags: ['sales'] },
      { id: 'salesforce-starter', name: 'Salesforce Starter', category: 'CRM', workflowTags: [] },
      { id: 'zoho-crm', name: 'Zoho CRM', category: 'CRM', workflowTags: [] },
      { id: 'cloudways', name: 'Cloudways', category: 'Managed Hosting', workflowTags: [] },
      { id: 'kinsta', name: 'Kinsta', category: 'Managed Hosting', workflowTags: [] }
    ],
    comparisons: []
  });
  const elements = new Map([
    ['#compare-catalog-data', Object.assign(makeEl('div'), { textContent: payload })],
    ['#compare-form', makeEl('form')],
    ['#compare-search', makeEl('input', { value: '' })],
    ['#compare-category', makeEl('select', { value: 'CRM' })],
    ['#compare-workflow', makeEl('select', { value: '' })],
    ['#compare-first', makeEl('select')],
    ['#compare-second', makeEl('select')],
    ['#compare-third', makeEl('select')],
    ['#comparison-result', makeEl('div')],
    ['#comparison-error', makeEl('p')],
    ['#download-comparison-csv', makeEl('button', { disabled: true })],
    ['#comparison-download-status', makeEl('p')]
  ]);
  elements.get('#compare-category').append(Object.assign(makeEl('option', { value: 'CRM' }), { selected: true }));
  elements.get('#compare-category').append(makeEl('option', { value: 'Hosting' }));
  vm.runInNewContext(compareJs, {
    URLSearchParams,
    location: { pathname: '/compare/', search: '' },
    history: { replaceState() {} },
    document: {
      querySelector(sel) { return elements.get(sel) ?? null; },
      createElement(tag) { return makeEl(tag); }
    }
  });
  assert.equal(elements.get('#compare-first').children.length, 8);
  assert.equal(elements.get('#compare-first').children[0].value, 'activecampaign');
  assert.equal(elements.get('#compare-first').value, 'hubspot');
  assert.equal(elements.get('#compare-second').value, 'pipedrive');
});
