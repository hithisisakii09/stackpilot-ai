import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  handlePricingAlertRequest,
  validatePricingAlertInput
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

test('validatePricingAlertInput validates email, tools array, and page path', () => {
  assert.equal(validatePricingAlertInput(null).ok, false);
  assert.equal(validatePricingAlertInput({ email: 'not-an-email' }).ok, false);
  assert.equal(validatePricingAlertInput({ email: 'user@example.com', tools: ['a', 'b', 'c', 'd'] }).ok, false);
  assert.equal(validatePricingAlertInput({ email: 'user@example.com', tools: ['<script>'] }).ok, false);
  assert.equal(validatePricingAlertInput({ email: 'user@example.com', page: '/compare/<bad>' }).ok, false);

  const valid = validatePricingAlertInput({
    email: 'buyer@agency.example',
    tools: ['HubSpot', 'Pipedrive'],
    page: '/compare/'
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.value.email, 'buyer@agency.example');
  assert.deepEqual(valid.value.tools, ['HubSpot', 'Pipedrive']);
});

test('handlePricingAlertRequest rejects non-POST and invalid JSON/email with 405/400', async () => {
  const getRes = await handlePricingAlertRequest(new Request('https://stackpilotai.app/api/pricing-alert', { method: 'GET' }));
  assert.equal(getRes.status, 405);

  const badJsonRes = await handlePricingAlertRequest(
    new Request('https://stackpilotai.app/api/pricing-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad'
    })
  );
  assert.equal(badJsonRes.status, 400);

  const badEmailRes = await handlePricingAlertRequest(
    new Request('https://stackpilotai.app/api/pricing-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'invalid' })
    })
  );
  assert.equal(badEmailRes.status, 400);
});

test('handlePricingAlertRequest returns unconfigured-fallback when RESEND_API_KEY is missing', async () => {
  const req = new Request('https://stackpilotai.app/api/pricing-alert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'buyer@agency.example',
      tools: ['HubSpot', 'Pipedrive'],
      page: '/compare/'
    })
  });
  const res = await handlePricingAlertRequest(req, {});
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.mode, 'unconfigured-fallback');
});

test('handlePricingAlertRequest sends email via Resend when RESEND_API_KEY is set', async () => {
  let calledUrl = '';
  let calledAuth = '';
  let sentPayload = null;
  const mockFetch = async (url, init) => {
    calledUrl = String(url);
    calledAuth = init.headers.Authorization;
    sentPayload = JSON.parse(init.body);
    return new Response(JSON.stringify({ id: 'email_123' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const req = new Request('https://stackpilotai.app/api/pricing-alert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'buyer@agency.example',
      tools: ['Semrush', 'Ahrefs'],
      page: '/compare/'
    })
  });
  const res = await handlePricingAlertRequest(
    req,
    {
      RESEND_API_KEY: 're_test_secret_123456',
      RESEND_FROM_EMAIL: 'Alerts <alerts@stackpilotai.app>',
      ALERT_NOTIFY_EMAIL: 'ops@stackpilotai.app'
    },
    mockFetch
  );
  assert.equal(res.status, 200);
  assert.equal(calledUrl, 'https://api.resend.com/emails');
  assert.equal(calledAuth, 'Bearer re_test_secret_123456');
  assert.equal(sentPayload.from, 'Alerts <alerts@stackpilotai.app>');
  assert.deepEqual(sentPayload.to, ['ops@stackpilotai.app']);
  assert.equal(sentPayload.subject, 'StackPilot Pricing Alert Signup: Semrush vs Ahrefs');
  assert.match(sentPayload.text, /buyer@agency\.example/);

  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.mode, 'resend');
  assert.equal(JSON.stringify(data).includes('re_test_secret_123456'), false);
});

test('handlePricingAlertRequest handles Resend errors cleanly without leaking secrets', async () => {
  const mockFetch = async () =>
    new Response(JSON.stringify({ message: 'Invalid API key re_secret_999' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' }
    });

  const req = new Request('https://stackpilotai.app/api/pricing-alert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'buyer@agency.example', tools: ['Kinsta'] })
  });
  const res = await handlePricingAlertRequest(req, { RESEND_API_KEY: 're_secret_999' }, mockFetch);
  assert.equal(res.status, 502);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(JSON.stringify(data).includes('re_secret_999'), false);
});

test('handlePricingAlertRequest fails closed with 503 on missing/erroring limiter and 429 when limit exceeded', async () => {
  const makeReq = () =>
    new Request('https://stackpilotai.app/api/pricing-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.20' },
      body: JSON.stringify({ email: 'buyer@agency.example', tools: ['Kinsta'] })
    });

  delete globalThis.caches;
  const unavailableRes = await handlePricingAlertRequest(makeReq(), {});
  assert.equal(unavailableRes.status, 503);
  assert.equal(unavailableRes.headers.get('Retry-After'), '60');

  globalThis.caches = createMemoryCaches();
  for (let i = 0; i < 10; i++) {
    const res = await handlePricingAlertRequest(makeReq(), {});
    assert.equal(res.status, 200);
  }
  const limitedRes = await handlePricingAlertRequest(makeReq(), {});
  assert.equal(limitedRes.status, 429);
  assert.equal(limitedRes.headers.get('Retry-After'), '60');
});
