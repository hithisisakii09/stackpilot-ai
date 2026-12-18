import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  handleStackAdvisorRequest,
  scoreCatalogDeterministically,
  validateAdvisorInput
} from '../worker/index.mjs';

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
  assert.equal(calledUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent');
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
