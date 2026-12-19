import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('compare-picker.js executes safeState() without TypeError and populates tool selectors', () => {
  const html = readFileSync(new URL('../src/pages/compare/index.astro', import.meta.url), 'utf8');
  assert.match(html, /<script type="module" src="\/scripts\/compare-picker\.js"><\/script>/);

  const source = readFileSync(new URL('../public/scripts/compare-picker.js', import.meta.url), 'utf8');
  // Ensure safeId RegExp is never passed directly as an Array.prototype.filter callback.
  assert.doesNotMatch(source, /\.filter\(\s*safeId\s*\)/);

  const makeEl = (tag, initial = {}) => {
    const children = [];
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      value: initial.value ?? '',
      disabled: Boolean(initial.disabled),
      min: initial.min ?? '',
      max: initial.max ?? '',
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
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      dispatchEvent(event) {
        const fn = listeners.get(event.type);
        if (fn) fn(event);
      },
      setAttribute() {}
      ,scrollIntoView() {}
    };
    return el;
  };

  const catalog = JSON.stringify([
    { id: 'hubspot', name: 'HubSpot', category: 'CRM', workflowTags: ['sales'], snapshot: { checkedAt: '2026-11-27', rows: [{ dimension: 'Seat pricing', summary: '$20–$150/seat/month from dated plans', sourceUrl: 'https://legal.hubspot.com/hubspot-product-and-services-catalog' }] }, costModel: { currency: 'USD', kind: 'per-seat', minMonthlyMinor: 2000, maxMonthlyMinor: 15000, checkedAt: '2026-11-27' } },
    { id: 'pipedrive', name: 'Pipedrive', category: 'CRM', workflowTags: ['sales'], snapshot: { checkedAt: '2026-11-27', rows: [{ dimension: 'Seat pricing', summary: '$14–$79 per seat each month', sourceUrl: 'https://www.pipedrive.com/en/crm/solutions/nimble-alternative' }] }, costModel: { currency: 'USD', kind: 'per-seat', minMonthlyMinor: 1400, maxMonthlyMinor: 7900, checkedAt: '2026-11-27' } }
  ]);
  const elements = new Map([
    ['#compare-form', makeEl('form', { dataset: { catalog } })],
    ['#compare-search', makeEl('input', { value: '' })],
    ['#compare-category', makeEl('select', { value: 'CRM' })],
    ['#compare-workflow', makeEl('select', { value: '' })],
    ['#compare-first', makeEl('select')],
    ['#compare-second', makeEl('select')],
    ['#compare-third', makeEl('select')],
    ['#comparison-result', makeEl('div')],
    ['#comparison-error', makeEl('p')],
    ['#download-comparison-csv', makeEl('button', { disabled: true })],
    ['#comparison-download-status', makeEl('p')],
    ['#compare-seats', makeEl('input', { value: '10', min: '1', max: '100' })],
    ['#compare-traffic', makeEl('input', { value: '10000', min: '0', max: '100000' })]
    ,['#comparison-cost-estimate', makeEl('section')]
    ,['#interactive-compare', makeEl('section')]
  ]);
  elements.get('#compare-category').append(Object.assign(makeEl('option', { value: 'CRM' }), { selected: true }));

  const context = {
    URLSearchParams,
    location: { pathname: '/compare/', search: '?category=CRM&a=hubspot&b=pipedrive&c=%3Cimg%3E&seats=22&traffic=45000', hash: '' },
    history: { replaceState() {} },
    document: {
      querySelector(sel) { return elements.get(sel) ?? null; },
      createElement(tag) { return makeEl(tag); },
      createTextNode(text) { const node = makeEl('text'); node.textContent = text; return node; }
    }
  };

  vm.runInNewContext(source, context);

  assert.equal(elements.get('#compare-first').children.length, 2);
  assert.equal(elements.get('#compare-first').value, 'hubspot');
  assert.equal(elements.get('#compare-second').value, 'pipedrive');
  assert.equal(elements.get('#compare-third').value, '');
  assert.equal(elements.get('#compare-seats').value, '22');
  assert.equal(elements.get('#compare-traffic').value, '45000');
  assert.equal(elements.get('#comparison-result').children.length, 3, 'URL selections auto-render without a submit click');
  const renderedText = (node) => node.textContent + node.children.map(renderedText).join('');
  assert.match(renderedText(elements.get('#comparison-result')), /Vendor-Doc Checked \(2026-11-27\)/);
  assert.match(renderedText(elements.get('#comparison-result')), /\$20–\$150\/seat\/month from dated plans/);

  vm.runInNewContext(source, {
    ...context,
    location: { pathname: '/compare/', search: '?a=hubspot&b=pipedrive', hash: '' }
  });
  assert.ok(elements.get('#comparison-result').children.length >= 3, 'a/b URL auto-renders the selected tools');
  assert.match(renderedText(elements.get('#comparison-result')), /Vendor-Doc Checked \(2026-11-27\)/);

  elements.get('#compare-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(elements.get('#comparison-result').children.length, 3);
  assert.equal(elements.get('#download-comparison-csv').disabled, false);

  // Also verify three distinct candidates render 4 header columns (Field + 3 tools).
  const threeCatalog = JSON.stringify([
    { id: 'hubspot', name: 'HubSpot', category: 'CRM', workflowTags: ['sales'], snapshot: { checkedAt: '2026-11-27', rows: [{ dimension: 'Seat pricing', summary: '$20–$150/seat/month', sourceUrl: 'https://legal.hubspot.com/hubspot-product-and-services-catalog' }] } },
    { id: 'pipedrive', name: 'Pipedrive', category: 'CRM', workflowTags: ['sales'], snapshot: { checkedAt: '2026-11-27', rows: [{ dimension: 'Seat pricing', summary: '$14–$79 per seat/month', sourceUrl: 'https://www.pipedrive.com/en/crm/solutions/nimble-alternative' }] } },
    { id: 'zoho', name: 'Zoho', category: 'CRM', workflowTags: ['sales'] }
  ]);
  elements.get('#compare-form').dataset.catalog = threeCatalog;
  const secondContext = {
    ...context,
    location: { pathname: '/compare/', search: '?category=CRM&tools=hubspot,pipedrive', hash: '' }
  };
  vm.runInNewContext(source, secondContext);
  assert.ok(elements.get('#comparison-result').children.length >= 3, 'legacy tools query auto-renders');
  assert.match(renderedText(elements.get('#comparison-result')), /Vendor-Doc Checked \(2026-11-27\)/);
  const table = elements.get('#comparison-result').children[2].children[0];
  assert.equal(table.children[1].children[0].children.length, 3);
});

test('compare picker hydrates validated a/b/c slugs and bounded planning values', () => {
  const html = readFileSync(new URL('../src/pages/compare/index.astro', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../public/scripts/compare-picker.js', import.meta.url), 'utf8');
  assert.match(html, /id="compare-seats"/);
  assert.match(html, /id="compare-traffic"/);
  assert.match(html, /id="copy-share-link"/);
  assert.match(source, /\['a', 'b', 'c'\]/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.doesNotMatch(source, /\.innerHTML\b/);
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.match(headers, /default-src 'none'; script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
  assert.match(headers, /img-src 'self' data:;.*frame-src 'none'/s);
  assert.doesNotMatch(html, /<script(?! type="application\/ld\+json")[^>]*>(?!\s*<\/script>)/i);
});
