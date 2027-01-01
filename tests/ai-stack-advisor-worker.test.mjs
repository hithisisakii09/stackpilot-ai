import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  checkIpRateLimit,
  estimateMonthlyUsd,
  handleStackAdvisorRequest,
  scoreCatalogDeterministically,
  validateAdvisorInput
} from '../worker/index.mjs';

function createMemoryCaches() {
  const store = new Map();
  return {
    default: {
      async match(req) {
        const res = store.get(typeof req === 'string' ? req : req.url);
        return res ? res.clone() : undefined;
      },
      async put(req, res) {
        store.set(typeof req === 'string' ? req : req.url, res.clone());
      }
    }
  };
}

let originalCaches;
beforeEach(() => {
  originalCaches = globalThis.caches;
  globalThis.caches = createMemoryCaches();
});
afterEach(() => {
  if (originalCaches === undefined) delete globalThis.caches;
  else globalThis.caches = originalCaches;
});

test('validateAdvisorInput enforces category, seats, budget, and priority bounds', () => {
  assert.equal(validateAdvisorInput(null).ok, false);
  assert.equal(validateAdvisorInput({ category: 'ERP', seats: 10, monthlyBudgetUsd: 200, priority: 'fast' }).ok, false);
  assert.equal(validateAdvisorInput({ category: 'CRM', seats: 0, monthlyBudgetUsd: 200, priority: 'fast' }).ok, false);
  assert.equal(validateAdvisorInput({ category: 'CRM', seats: 501, monthlyBudgetUsd: 200, priority: 'fast' }).ok, false);
  assert.equal(validateAdvisorInput({ category: 'CRM', seats: 10, monthlyBudgetUsd: -1, priority: 'fast' }).ok, false);
  assert.equal(validateAdvisorInput({ category: 'CRM', seats: 10, monthlyBudgetUsd: 200, priority: '<script>' }).ok, false);

  const valid = validateAdvisorInput({
    category: 'CRM',
    seats: 12,
    monthlyBudgetUsd: 300,
    priority: 'CSV export and predictable per-seat pricing',
    currentTool: 'HubSpot'
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.value.seats, 12);
});

test('handleStackAdvisorRequest rejects non-POST and invalid JSON with 405/400', async () => {
  const getRes = await handleStackAdvisorRequest(new Request('https://stackpilotai.app/api/stack-advisor', { method: 'GET' }));
  assert.equal(getRes.status, 405);

  const badJsonRes = await handleStackAdvisorRequest(
    new Request('https://stackpilotai.app/api/stack-advisor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid'
    })
  );
  assert.equal(badJsonRes.status, 400);
});

test('handleStackAdvisorRequest falls back deterministically when GEMINI_API_KEY is missing', async () => {
  const req = new Request('https://stackpilotai.app/api/stack-advisor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'Hosting',
      seats: 5,
      monthlyBudgetUsd: 100,
      priority: 'managed WordPress staging and backups'
    })
  });
  const res = await handleStackAdvisorRequest(req, {});
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.mode, 'grounded-fallback');
  assert.equal(data.category, 'Hosting');
  assert.ok(data.recommendedIds.length >= 2 && data.recommendedIds.length <= 3);
  assert.ok(data.recommendations.every((r) => r.category === 'Hosting' && r.profileUrl.startsWith('/software/')));
});

test('handleStackAdvisorRequest uses Gemini 2.5 Flash-Lite when key is set and grounds IDs strictly', async () => {
  let calledUrl = '';
  let calledHeaderKey = '';
  const mockFetch = async (url, init) => {
    calledUrl = String(url);
    calledHeaderKey = init.headers['x-goog-api-key'];
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    recommendedIds: ['pipedrive', 'hallucinated-crm', 'zoho-crm'],
                    summary: 'Pipedrive and Zoho CRM fit a 10-seat sales pipeline under $250/mo.',
                    tradeoffs: ['Pipedrive: $14/seat/mo base', 'Zoho CRM: edition-gated workflows'],
                    nextSteps: ['Confirm annual vs monthly billing with both vendors.']
                  })
                }
              ]
            }
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const req = new Request('https://stackpilotai.app/api/stack-advisor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'CRM',
      seats: 10,
      monthlyBudgetUsd: 250,
      priority: 'pipeline visibility'
    })
  });
  const res = await handleStackAdvisorRequest(req, { GEMINI_API_KEY: 'AIzaTestKey1234567890' }, mockFetch);
  assert.equal(res.status, 200);
  assert.equal(calledUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(calledHeaderKey, 'AIzaTestKey1234567890');

  const data = await res.json();
  assert.equal(data.mode, 'ai');
  assert.deepEqual(data.recommendedIds, ['pipedrive', 'zoho-crm']);
  assert.equal(data.recommendedIds.includes('hallucinated-crm'), false);
  assert.equal(data.estimatedMonthlyUsd, 140);
  assert.equal(JSON.stringify(data).includes('AIzaTestKey1234567890'), false);
});

test('handleStackAdvisorRequest falls back cleanly on Gemini 429 without leaking secrets', async () => {
  const mockFetch = async () =>
    new Response(JSON.stringify({ error: { message: 'Quota exceeded for AIzaSecretLeakTest999' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '60' }
    });

  const req = new Request('https://stackpilotai.app/api/stack-advisor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'SEO',
      seats: 3,
      monthlyBudgetUsd: 400,
      priority: 'backlink index and keyword research'
    })
  });
  const res = await handleStackAdvisorRequest(req, { GEMINI_API_KEY: 'AIzaSecretLeakTest999' }, mockFetch);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.mode, 'grounded-fallback');
  assert.ok(data.recommendedIds.length >= 2);
  assert.equal(JSON.stringify(data).includes('AIzaSecretLeakTest999'), false);
});

test('wrangler.jsonc configures worker/index.mjs and ASSETS binding cleanly', () => {
  const wrangler = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(wrangler.main, 'worker/index.mjs');
  assert.equal(wrangler.assets.binding, 'ASSETS');
  assert.equal(wrangler.assets.directory, './dist');
  assert.equal(wrangler.assets.not_found_handling, '404-page');
  assert.ok(existsSync(new URL('../src/pages/tools/ai-stack-advisor/index.astro', import.meta.url)));
  assert.ok(existsSync(new URL('../public/scripts/ai-stack-advisor.js', import.meta.url)));
});

test('scoreCatalogDeterministically only returns known IDs in the requested category', () => {
  for (const category of ['CRM', 'SEO', 'Hosting']) {
    const out = scoreCatalogDeterministically({
      category,
      seats: 8,
      monthlyBudgetUsd: 200,
      priority: 'predictable pricing',
      currentTool: ''
    });
    assert.equal(out.mode, 'grounded-fallback');
    assert.ok(out.recommendations.every((r) => r.category === category));
  }
});

test('advisor strictly handles $0 budget and preserves null unknown prices (never defaults to $20)', () => {
  const fixtureCatalog = [
    {
      id: 'paid-tool',
      name: 'Paid Tool',
      category: 'CRM',
      description: 'Paid pipeline CRM.',
      startingPriceUsdPerSeat: 14,
      billingModel: 'per-seat',
      highlight: 'Paid tier'
    },
    {
      id: 'free-tool',
      name: 'Free Tool',
      category: 'CRM',
      description: 'Open free pipeline CRM.',
      startingPriceUsdPerSeat: 0,
      billingModel: 'flat-monthly',
      highlight: 'Free base plan'
    },
    {
      id: 'unknown-price-tool',
      name: 'Unknown Price Tool',
      category: 'CRM',
      description: 'Custom quote CRM.',
      startingPriceUsdPerSeat: null,
      billingModel: 'per-seat',
      highlight: 'Contact vendor for quote'
    }
  ];

  // (a) $0 budget vs paid product => withinBudget: false
  // (b) $0 budget vs $0/free product => withinBudget: true
  // (c) missing price => null (never $20)
  const zeroBudgetOut = scoreCatalogDeterministically(
    { category: 'CRM', seats: 5, monthlyBudgetUsd: 0, priority: 'pipeline', currentTool: '' },
    fixtureCatalog
  );
  const byId = Object.fromEntries(zeroBudgetOut.recommendations.map((r) => [r.id, r]));
  assert.equal(zeroBudgetOut.recommendedIds[0], 'free-tool');
  assert.equal(byId['free-tool'].withinBudget, true);
  assert.equal(byId['free-tool'].estimatedMonthlyUsd, 0);
  assert.equal(byId['paid-tool'].withinBudget, false);
  assert.equal(byId['paid-tool'].estimatedMonthlyUsd, 70);
  assert.equal(byId['unknown-price-tool'].startingPriceUsdPerSeat, null);
  assert.equal(byId['unknown-price-tool'].estimatedMonthlyUsd, null);
  assert.equal(byId['unknown-price-tool'].estimatedAnnualUsd, null);
  assert.equal(byId['unknown-price-tool'].withinBudget, null);
  assert.ok(zeroBudgetOut.tradeoffs.some((line) => line.includes('Unknown Price Tool: price unknown')));

  // Missing/non-numeric price as primary item explicitly flags unknown price in summary
  const unknownOnly = scoreCatalogDeterministically(
    { category: 'CRM', seats: 5, monthlyBudgetUsd: 100, priority: 'quote', currentTool: '' },
    [{ ...fixtureCatalog[2], startingPriceUsdPerSeat: 'not-a-number' }]
  );
  assert.equal(unknownOnly.estimatedMonthlyUsd, null);
  assert.equal(unknownOnly.recommendations[0].startingPriceUsdPerSeat, null);
  assert.equal(unknownOnly.recommendations[0].withinBudget, null);
  assert.match(unknownOnly.summary, /price unknown/i);
  assert.equal(estimateMonthlyUsd({ startingPriceUsdPerSeat: undefined, billingModel: 'per-seat' }, 10), null);
});

test('monday CRM uses bundle-safe wording in both summary and Key tradeoffs (never ~$120/mo)', () => {
  const out = scoreCatalogDeterministically(
    { category: 'CRM', seats: 10, monthlyBudgetUsd: 250, priority: 'work-management seat bundles', currentTool: '' },
    [
      {
        id: 'monday-crm',
        name: 'monday CRM',
        category: 'CRM',
        description: 'Work-management CRM sold in tiered seat bundles.',
        startingPriceUsdPerSeat: 12,
        billingModel: 'per-seat',
        seatBundleMin: 3,
        highlight: 'Sold in fixed multi-seat bundles (starting at a 3-seat minimum).'
      }
    ]
  );
  assert.doesNotMatch(out.summary, /~\$120\/mo/);
  assert.match(out.summary, /fixed multi-seat bundles \(3-seat min\)/i);
  assert.equal(out.tradeoffs.length, 1);
  assert.doesNotMatch(out.tradeoffs[0], /~\$120\/mo/);
  assert.match(out.tradeoffs[0], /^monday CRM: \$12\/seat\/mo list base rate — sold in fixed multi-seat bundles \(3-seat min\)/);
  const clientSrc = readFileSync(new URL('../public/scripts/ai-stack-advisor.js', import.meta.url), 'utf8');
  assert.match(clientSrc, /list base rate — sold in fixed multi-seat bundles/);
});

test('handleStackAdvisorRequest fails closed with 503 when rate limiter is unavailable or throws, and 429 when limit exceeded', async () => {
  const makeReq = () =>
    new Request('https://stackpilotai.app/api/stack-advisor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
      body: JSON.stringify({
        category: 'CRM',
        seats: 5,
        monthlyBudgetUsd: 200,
        priority: 'pipeline'
      })
    });

  // Missing caches.default binding => 503 fail-closed
  delete globalThis.caches;
  const missingRes = await handleStackAdvisorRequest(makeReq(), {});
  assert.equal(missingRes.status, 503);
  assert.equal(missingRes.headers.get('Retry-After'), '60');
  assert.deepEqual(await checkIpRateLimit(makeReq(), undefined), { allowed: false, reason: 'unavailable' });

  // Limiter match() throws => 503 fail-closed
  globalThis.caches = {
    default: {
      async match() { throw new Error('cache outage'); },
      async put() {}
    }
  };
  const matchThrowRes = await handleStackAdvisorRequest(makeReq(), {});
  assert.equal(matchThrowRes.status, 503);
  assert.equal(matchThrowRes.headers.get('Retry-After'), '60');

  // Limiter put() throws => 503 fail-closed
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() { throw new Error('cache write failure'); }
    }
  };
  const putThrowRes = await handleStackAdvisorRequest(makeReq(), {});
  assert.equal(putThrowRes.status, 503);
  assert.equal(putThrowRes.headers.get('Retry-After'), '60');

  // 10 allowed requests, 11th returns 429 with Retry-After
  globalThis.caches = createMemoryCaches();
  for (let i = 0; i < 10; i++) {
    const res = await handleStackAdvisorRequest(makeReq(), {});
    assert.equal(res.status, 200, `Request ${i + 1} should succeed`);
  }
  const limitedRes = await handleStackAdvisorRequest(makeReq(), {});
  assert.equal(limitedRes.status, 429);
  assert.equal(limitedRes.headers.get('Retry-After'), '60');
});

test('advisor Astro page and client fallback preserve null prices and strictly enforce $0 budget', () => {
  const astroSrc = readFileSync(new URL('../src/pages/tools/ai-stack-advisor/index.astro', import.meta.url), 'utf8');
  const clientSrc = readFileSync(new URL('../public/scripts/ai-stack-advisor.js', import.meta.url), 'utf8');

  assert.equal(astroSrc.includes(': 20'), false, 'ai-stack-advisor/index.astro must not default missing prices to 20');
  assert.ok(astroSrc.includes('normalizeStartingPrice'), 'ai-stack-advisor/index.astro must normalize prices to null');
  assert.equal(clientSrc.includes('monthlyBudgetUsd === 0 ? true'), false, 'client fallback must not treat $0 budget as unlimited');
  assert.ok(clientSrc.includes('evaluateWithinBudget'), 'client fallback must use evaluateWithinBudget');

  // Execute client fallback + renderResults inside a minimal vm sandbox
  const makeEl = () => ({
    textContent: '',
    hidden: true,
    className: '',
    href: '',
    children: [],
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren() { this.children = []; }
  });
  const elements = new Map([
    ['advisor-results', makeEl()],
    ['advisor-summary', makeEl()],
    ['advisor-cards', makeEl()],
    ['advisor-tradeoffs', makeEl()],
    ['advisor-next-steps', makeEl()],
    ['advisor-compare-cta', makeEl()]
  ]);
  const sandbox = {
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById(id) { return elements.get(id) || null; },
      createElement() { return makeEl(); }
    },
    console
  };
  vm.runInNewContext(`${clientSrc}\nglobalThis.__test = { computeClientFallback, renderResults };`, sandbox);

  const embedded = {
    catalog: [
      { id: 'paid-crm', name: 'Paid CRM', category: 'CRM', description: 'Pipeline tool', startingPriceUsdPerSeat: 14, billingModel: 'per-seat', highlight: 'Paid' },
      { id: 'free-crm', name: 'Free CRM', category: 'CRM', description: 'Pipeline tool', startingPriceUsdPerSeat: 0, billingModel: 'flat-monthly', highlight: 'Free' },
      { id: 'unknown-crm', name: 'Unknown CRM', category: 'CRM', description: 'Pipeline tool', startingPriceUsdPerSeat: null, billingModel: 'per-seat', highlight: 'Quote' }
    ],
    comparisons: []
  };

  const out = sandbox.__test.computeClientFallback(
    { category: 'CRM', seats: 5, monthlyBudgetUsd: 0, priority: 'pipeline', currentTool: '' },
    embedded
  );
  const byId = Object.fromEntries(out.recommendations.map((r) => [r.id, r]));
  assert.equal(out.recommendedIds[0], 'free-crm');
  assert.equal(byId['free-crm'].withinBudget, true);
  assert.equal(byId['paid-crm'].withinBudget, false);
  assert.equal(byId['unknown-crm'].startingPriceUsdPerSeat, null);
  assert.equal(byId['unknown-crm'].estimatedMonthlyUsd, null);
  assert.equal(byId['unknown-crm'].estimatedAnnualUsd, null);
  assert.equal(byId['unknown-crm'].withinBudget, null);
  assert.ok(out.tradeoffs.some((t) => t.includes('Unknown CRM: price unknown')));

  // Ensure renderResults handles null prices safely without throwing
  assert.doesNotThrow(() => sandbox.__test.renderResults(out));
  const cardTexts = elements.get('advisor-cards').children.map((card) => card.children.map((c) => c.textContent).join(' | '));
  assert.ok(cardTexts.some((t) => t.includes('Unknown CRM') && t.includes('price unknown')));
});
