import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const youtube = await import('../src/platform/agents/youtube-shorts.mjs');
const cadence = await import('../src/platform/agents/outreach-cadence.mjs').catch(() => ({}));
const sender = await import('../src/platform/agents/email-sender.mjs').catch(() => ({}));
const STOP_OUTREACH_STATUSES = cadence.STOP_OUTREACH_STATUSES || [];
import { auditLocalControlPlaneExport } from '../src/lib/local-control-plane-export.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WORKFLOWS = [
  'agent-research-monitor.yml',
  'agent-seo-builder.yml',
  'agent-traffic-distribution.yml',
  'agent-youtube-shorts.yml',
  'agent-vendor-outreach.yml',
  'agent-ceo-briefing.yml'
];
const read = path => readFileSync(resolve(ROOT, path), 'utf8');

test('six agent workflows arm auto-merge and push only unique run branches', () => {
  for (const workflow of WORKFLOWS) {
    const source = read('.github/workflows/' + workflow);
    assert.match(source, /gh pr merge --auto --squash --delete-branch/,
      workflow + ' must request CI-gated auto-merge');
    assert.match(source, /PR_URL=\$\(gh pr (?:create|view)/, workflow + ' must capture PR URL');
    assert.match(source, /agent\/[a-z0-9-]+-latest/,
      workflow + ' must use a rolling agent branch');
    assert.match(source, /git push -u --force-with-lease origin/,
      workflow + ' must force-with-lease push to update rolling PRs');
    assert.doesNotMatch(source, /git push(?:\s+-[a-z]+)*\s+(?:origin\s+)?main\b/,
      workflow + ' must never push directly to main');
    assert.match(source, /pull-requests:\s*write/);
    assert.match(source, /node-version:\s*['"]22\.23\.4['"]/);
    if (workflow === 'agent-youtube-shorts.yml') {
      assert.match(source, /GH_TOKEN:\s*\$\{\{\s*secrets\.GH_AGENT_PAT\s*\}\}/,
        'Agent 3B must use the PAT so its PR starts required checks');
      assert.match(source, /Verify PR automation token[\s\S]*GH_AGENT_PAT is required/,
        'Agent 3B must refuse to upload if it cannot open a CI-triggering PR');
      assert.match(source, /0 6 \* \* \*/, 'Agent 3B schedule must be daily');
    } else {
      assert.match(source, /GH_TOKEN:\s*\$\{\{\s*secrets\.GH_AGENT_PAT\s*\|\|\s*github\.token\s*\}\}/,
        workflow + ' must use the optional agent PAT for PR API calls so CI can run on bot-opened PRs');
    }
    assert.match(source, /uses:\s*actions\/checkout@[^\r\n]+[\s\S]{0,180}?token:\s*\$\{\{\s*secrets\.GH_AGENT_PAT\s*\|\|\s*github\.token\s*\}\}/,
      workflow + ' must use the agent PAT for checkout and authenticated pushes');
  }
});

test('pull-request validation and Chromium acceptance stay enabled for main PRs', () => {
  const ci = read('.github/workflows/ci.yml');
  const browser = read('.github/workflows/browser-qa.yml');
  assert.match(ci, /pull_request:\s*\r?\n\s+branches:\s*\[main\]/,
    'Validate and build must run for PRs targeting main');
  assert.match(browser, /pull_request:\s*\r?\n\s+branches:\s*\[main\]/,
    'Browser acceptance must run for PRs targeting main');
  assert.match(ci, /name: Validate and build/);
  assert.match(browser, /name: Browser acceptance \(Chromium\)/);
});

test('YouTube privacy defaults to private, accepts the allowlist, and rejects unknown values', () => {
  assert.equal(typeof youtube.resolveYouTubePrivacyStatus, 'function', 'privacy resolver must exist');
  const { resolveYouTubePrivacyStatus } = youtube;
  const previousPrivacyStatus = process.env.STACKPILOT_YOUTUBE_PRIVACY_STATUS;
  try {
    delete process.env.STACKPILOT_YOUTUBE_PRIVACY_STATUS;
    assert.equal(resolveYouTubePrivacyStatus(), 'private');
  } finally {
    if (previousPrivacyStatus === undefined) delete process.env.STACKPILOT_YOUTUBE_PRIVACY_STATUS;
    else process.env.STACKPILOT_YOUTUBE_PRIVACY_STATUS = previousPrivacyStatus;
  }
  for (const value of ['private', 'unlisted', 'public']) {
    assert.equal(resolveYouTubePrivacyStatus(value), value);
  }
  for (const value of ['', 'PUBLIC', 'friends', 'listed']) {
    assert.throws(() => resolveYouTubePrivacyStatus(value), /privacyStatus/i);
  }
  const workflow = read('.github/workflows/agent-youtube-shorts.yml');
  const jobEnv = workflow.match(/    env:\s*\r?\n([\s\S]*?)(?=\r?\n    steps:)/)?.[1] || '';
  assert.doesNotMatch(jobEnv, /STACKPILOT_YOUTUBE_PRIVACY_STATUS:/,
    'YouTube privacy status must not be inherited by verification steps');
  assert.equal((workflow.match(/STACKPILOT_YOUTUBE_PRIVACY_STATUS:/g) || []).length, 1,
    'YouTube privacy status must be configured exactly once');
  const publisherStep = workflow.match(/      - name: Run YouTube Shorts Publisher([\s\S]*?)(?=\r?\n      - (?:name|uses):|$)/)?.[1] || '';
  assert.match(publisherStep, /^          STACKPILOT_YOUTUBE_PRIVACY_STATUS:/m,
    'YouTube privacy status must be scoped to the publisher step');
  assert.match(workflow, /privacy_status:[\s\S]*type:\s*choice/);
  assert.match(workflow, /options:\s*\['public',\s*'private',\s*'unlisted'\]/);
  assert.match(workflow, /default:\s*public/);
  assert.match(workflow, /STACKPILOT_YOUTUBE_PRIVACY_STATUS:\s*\$\{\{\s*inputs\.privacy_status\s*\|\|\s*'public'\s*\}\}/);
  assert.match(workflow, /0 6 \* \* \*/, 'scheduled uploads run daily');
  assert.doesNotMatch(workflow, /github\.event\.inputs\.slug/, 'dispatch slug must not be shell-interpolated');
  const outreachWorkflow = read('.github/workflows/agent-vendor-outreach.yml');
  assert.match(outreachWorkflow, /STACKPILOT_ALLOW_LIVE_OUTREACH_SEND:\s*\$\{\{\s*vars\.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND \|\| 'false' \}\}/);
  assert.match(outreachWorkflow, /RESEND_API_KEY:\s*\$\{\{\s*secrets\.RESEND_API_KEY \}\}/);
  assert.match(outreachWorkflow, /agent-vendor-outreach\.mjs --live --write --send-live/);
  const outreachScript = read('scripts/agent-vendor-outreach.mjs');
  assert.match(outreachScript, /sendLiveRequested && writeMode/);
  assert.match(outreachScript, /contactEmailVerified !== true/);
  assert.match(outreachScript, /evaluateVendorOutreachEligibility/);
});

const now = '2026-11-30T12:00:00.000Z';
const record = (overrides = {}) => ({
  status: 'not_contacted',
  touchCount: 0,
  lastSentAt: null,
  ...overrides
});

test('outreach cadence permits three touches only with a full seven UTC days between them', () => {
  assert.equal(typeof cadence.evaluateVendorOutreachEligibility, 'function', 'cadence evaluator must exist');
  const { MAX_OUTREACH_TOUCHES, MIN_OUTREACH_COOLDOWN_DAYS, STOP_OUTREACH_STATUSES, evaluateVendorOutreachEligibility } = cadence;
  assert.equal(MAX_OUTREACH_TOUCHES, 3);
  assert.equal(MIN_OUTREACH_COOLDOWN_DAYS, 7);
  assert.deepEqual(STOP_OUTREACH_STATUSES,
    ['replied', 'approved', 'declined', 'unsubscribed', 'portal_only', 'completed_no_response']);
  assert.deepEqual(evaluateVendorOutreachEligibility(record(), now), {
    eligible: true, nextTouchNumber: 1, touchType: 'initial'
  });
  assert.deepEqual(evaluateVendorOutreachEligibility(record({
    status: 'in_progress', touchCount: 1, lastSentAt: '2026-11-23T12:00:00.000Z'
  }), now), { eligible: true, nextTouchNumber: 2, touchType: 'followup_1' });
  assert.deepEqual(evaluateVendorOutreachEligibility(record({
    status: 'in_progress', touchCount: 2, lastSentAt: '2026-11-23T12:00:00.000Z'
  }), now), { eligible: true, nextTouchNumber: 3, touchType: 'final_followup' });
  assert.deepEqual(evaluateVendorOutreachEligibility(record({
    status: 'in_progress', touchCount: 3, lastSentAt: '2026-11-23T12:00:00.000Z'
  }), now), { eligible: false, reason: 'max_touches_reached' });
  assert.deepEqual(evaluateVendorOutreachEligibility(record({
    status: 'in_progress', touchCount: 1, lastSentAt: '2026-11-24T12:00:00.000Z'
  }), now), { eligible: false, reason: 'cooldown_active' });
  for (const status of STOP_OUTREACH_STATUSES) {
    assert.deepEqual(evaluateVendorOutreachEligibility(record({ status }), now), {
      eligible: false, reason: 'stopped_status'
    });
  }
});

test('sender never calls fetch for stop states, a six-day cooldown, or exhausted touches', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, status: 200, json: async () => ({ id: 'unexpected' }) }; };
  const apiKey = 're_secret_value_must_never_escape';
  for (const status of STOP_OUTREACH_STATUSES) {
    const result = await sender.sendOutreachEmail(senderInput({
      allowLiveSend: true, apiKey, fetchImpl,
      cadenceRecord: { status, touchCount: 0, lastSentAt: null }
    }));
    assert.equal(result.sent, false);
    assert.equal(result.reason, 'stopped_status');
  }
  const cooldown = await sender.sendOutreachEmail(senderInput({
    allowLiveSend: true, apiKey, fetchImpl,
    cadenceRecord: { status: 'in_progress', touchCount: 1, lastSentAt: '2026-11-24T12:00:00.000Z' }
  }));
  assert.equal(cooldown.reason, 'cooldown_active');
  const exhausted = await sender.sendOutreachEmail(senderInput({
    allowLiveSend: true, apiKey, fetchImpl,
    cadenceRecord: { status: 'in_progress', touchCount: 3, lastSentAt: '2026-11-23T12:00:00.000Z' }
  }));
  assert.equal(exhausted.reason, 'max_touches_reached');
  assert.equal(calls, 0);
});

test('outreach records remain portal-only until contact evidence is explicitly verified', () => {
  const contacts = JSON.parse(read('src/data/agent-vendor-outreach-state.json'));
  assert.equal(contacts.schemaVersion, 1);
  assert.equal(contacts.records.find(item => item.vendorSlug === 'ahrefs').status, 'portal_only');
  const products = JSON.parse(read('src/data/products.json'));
  const extended = JSON.parse(read('src/data/extended-catalog.json')).products;
  assert.equal(products.length + extended.length, 20);
  assert.ok([...products, ...extended].every(item => item.affiliateUrl === null));
});

test('YouTube CLI rejects an invalid privacy environment value before any live work', () => {
  const env = { ...process.env, STACKPILOT_YOUTUBE_PRIVACY_STATUS: 'friends-only' };
  const result = spawnSync(process.execPath, ['scripts/agent-youtube-shorts.mjs', '--dry-run'], {
    cwd: ROOT, env, encoding: 'utf8'
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid STACKPILOT_YOUTUBE_PRIVACY_STATUS/);
});

test('outreach cadence rejects hostile objects, bad timestamps and invalid touch counts', () => {
  assert.equal(typeof cadence.evaluateVendorOutreachEligibility, 'function', 'cadence evaluator must exist');
  const { evaluateVendorOutreachEligibility } = cadence;
  const proxy = new Proxy(record(), { get() { throw new Error('proxy trap must not run'); } });
  assert.throws(() => evaluateVendorOutreachEligibility(proxy, now), /Invalid|plain/i);
  assert.throws(() => evaluateVendorOutreachEligibility(Object.assign(Object.create({ polluted: true }), record()), now), /Invalid|plain/i);
  for (const touchCount of [-1, 4, 1.5, '1']) {
    assert.throws(() => evaluateVendorOutreachEligibility(record({ touchCount }), now), /touchCount/i);
  }
  for (const date of ['2026-02-30T00:00:00.000Z', 'yesterday', '2026-11-30']) {
    assert.throws(() => evaluateVendorOutreachEligibility(record({ status: 'in_progress', touchCount: 1, lastSentAt: date }), now), /invalid|date|timestamp/i);
  }
  assert.throws(() => evaluateVendorOutreachEligibility(record(), 'invalid'), /invalid|date|timestamp/i);
});

const senderInput = extra => ({
  to: 'partner@vendor.example',
  subject: 'A plain documentation question',
  text: 'Could you verify the factual summary on our public profile?',
  cadenceRecord: { status: 'not_contacted', touchCount: 0, lastSentAt: null },
  nowIso: now,
  ...extra
});

test('Resend sender is double-gated with zero network calls while disabled or unconfigured', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('must not send'); };
  assert.equal(typeof sender.sendOutreachEmail, 'function', 'email sender must exist');
  const { sendOutreachEmail } = sender;
  assert.deepEqual(await sendOutreachEmail(senderInput({ fetchImpl })), {
    sent: false, status: null, messageId: null, reason: 'live_outreach_send_disabled'
  });
  assert.deepEqual(await sendOutreachEmail(senderInput({ allowLiveSend: true, fetchImpl })), {
    sent: false, status: null, messageId: null, reason: 'live_outreach_send_disabled'
  });
  assert.equal(calls, 0);
});

test('Resend sender uses only the fixed HTTPS API, fixed sender, opt-out, and sanitized results', async () => {
  assert.equal(typeof sender.sendOutreachEmail, 'function', 'email sender must exist');
  const { RESEND_EMAILS_URL, sendOutreachEmail } = sender;
  assert.equal(RESEND_EMAILS_URL, 'https://api.resend.com/emails');
  const apiKey = 're_secret_value_must_never_escape';
  let request;
  const sent = await sendOutreachEmail(senderInput({
    allowLiveSend: true,
    apiKey,
    fetchImpl: async (url, init) => {
      request = { url, init };
      return { ok: true, status: 200, json: async () => ({ id: 'msg_123' }) };
    }
  }));
  assert.deepEqual(sent, { sent: true, status: 200, messageId: 'msg_123' });
  assert.equal(request.url, RESEND_EMAILS_URL);
  assert.equal(request.init.redirect, 'error');
  assert.equal(request.init.headers.Authorization, 'Bearer ' + apiKey);
  assert.match(request.init.headers['Idempotency-Key'], /^outreach-[a-f0-9]{64}$/);
  const payload = JSON.parse(request.init.body);
  assert.equal(payload.from, 'StackPilot AI <hello@stackpilotai.app>');
  assert.equal(payload.to[0], 'partner@vendor.example');
  assert.match(payload.text, /Reply 'stop' anytime and we won't follow up again\./);
  assert.equal(JSON.stringify(sent).includes(apiKey), false);
});

test('Resend sender never leaks the key from HTTP or fetch errors and rejects malformed recipients before fetch', async () => {
  assert.equal(typeof sender.sendOutreachEmail, 'function', 'email sender must exist');
  const { sendOutreachEmail } = sender;
  const apiKey = 're_secret_value_must_never_escape';
  let calls = 0;
  const httpFailure = await sendOutreachEmail(senderInput({
    allowLiveSend: true, apiKey,
    fetchImpl: async () => {
      calls++;
      return { ok: false, status: 429, json: async () => ({ message: apiKey }) };
    }
  }));
  assert.deepEqual(httpFailure, { sent: false, status: 429, messageId: null });
  const networkFailure = await sendOutreachEmail(senderInput({
    allowLiveSend: true, apiKey,
    fetchImpl: async () => { calls++; throw new Error('oops ' + apiKey); }
  }));
  assert.deepEqual(networkFailure, { sent: false, status: null, messageId: null });
  assert.equal(JSON.stringify([httpFailure, networkFailure]).includes(apiKey), false);
  assert.equal(calls, 2);
  await assert.rejects(sendOutreachEmail(senderInput({
    to: 'not-an-email', allowLiveSend: true, apiKey,
    fetchImpl: async () => { calls++; }
  })), /recipient/i);
  assert.equal(calls, 2);
});

test('static export blocks Phase 24 private modules and secret/config markers', () => {
  const files = [
    { path: 'assets/outreach-cadence.mjs', content: 'evaluateVendorOutreachEligibility' },
    { path: 'assets/email-sender.mjs', content: 'https://api.resend.com/emails' },
    { path: 'assets/config.js', content: 'RESEND_API_KEY STACKPILOT_ALLOW_LIVE_OUTREACH_SEND STACKPILOT_YOUTUBE_PRIVACY_STATUS' }
  ];
  assert.deepEqual(auditLocalControlPlaneExport(files), {
    checkedFiles: 3,
    violations: Array(3).fill('Local control-plane material in static output')
  });
});
