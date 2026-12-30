import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  collectMonitoredVendorUrls,
  normalizeDocumentText,
  computeDocumentFingerprint,
  fetchVendorDocument,
  runResearchMonitor,
  refreshVerifiedFactsCheckedAt,
  extractOfficialVendorEmails,
  discoverVendorContacts,
  formatMonitorReportMarkdown
} from '../src/platform/agents/research-monitor.mjs';
import { validateAffiliateCandidates } from '../src/lib/affiliate-readiness.mjs';
import { validateVerifiedVendorFacts } from '../src/lib/verified-vendor-facts.mjs';
import { auditLocalControlPlaneExport } from '../src/lib/local-control-plane-export.mjs';
import { routeAiRequest } from '../src/platform/ai/router.mjs';
import {
  createFreeTierModelRegistry,
  createGeminiFreeAdapter,
  createOpenAIFallbackAdapter
} from '../src/platform/ai/live-adapters.mjs';
import { executeLiveRoutedPrompt } from '../src/platform/ai/live-runner.mjs';

const NOW = '2026-11-27T02:30:00.000Z';
const verifiedFacts = JSON.parse(readFileSync(new URL('../src/data/verified-vendor-facts.json', import.meta.url), 'utf8'));

test('default runResearchMonitor fails closed with live_monitor_disabled and zero fetch/AI calls', async () => {
  let fetches = 0;
  let aiCalls = 0;
  const res = await runResearchMonitor({
    verifiedFacts,
    fingerprints: { schemaVersion: 1, updatedAt: null, urls: {} },
    fetchImpl: async () => { fetches++; throw new Error('Must not fetch'); },
    runAiPrompt: async () => { aiCalls++; throw new Error('Must not call AI'); },
    allowLiveMonitor: false,
    now: NOW
  });

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'live_monitor_disabled');
  assert.equal(res.estimatedCostMinor, 0);
  assert.equal(fetches, 0);
  assert.equal(aiCalls, 0);
});

test('collectMonitoredVendorUrls extracts sorted deduplicated URLs and rejects SSRF/non-HTTPS/tracking URLs', () => {
  const entries = collectMonitoredVendorUrls(verifiedFacts);
  assert.equal(entries.length, 13);
  assert.deepEqual(
    entries.map(e => e.url),
    [...entries.map(e => e.url)].sort((a, b) => a.localeCompare(b, 'en'))
  );
  const cloudways = entries.find(e => e.url === 'https://www.cloudways.com/en/pricing.php');
  assert.ok(cloudways);
  assert.equal(cloudways.references.length, 2);

  const badHost = structuredClone(verifiedFacts);
  badHost['hubspot-vs-pipedrive'].rows[0].first.sourceUrl = 'https://evil.example/docs';
  assert.throws(() => collectMonitoredVendorUrls(badHost), /official|domain|allowlist/i);

  const badHttp = structuredClone(verifiedFacts);
  badHttp['hubspot-vs-pipedrive'].rows[0].first.sourceUrl = 'http://legal.hubspot.com/hubspot-product-and-services-catalog';
  assert.throws(() => collectMonitoredVendorUrls(badHttp), /HTTPS/i);

  const badUtm = structuredClone(verifiedFacts);
  badUtm['hubspot-vs-pipedrive'].rows[0].first.sourceUrl = 'https://legal.hubspot.com/hubspot-product-and-services-catalog?utm_source=test';
  assert.throws(() => collectMonitoredVendorUrls(badUtm), /tracking|referral/i);
});

test('normalizeDocumentText strips scripts/styles/tags cleanly and computeDocumentFingerprint is deterministic', () => {
  const html = `
    <!doctype html>
    <html>
      <head>
        <title>Pricing</title>
        <style>.x { color: red; }</style>
        <script>console.log("secret_js");</script>
      </head>
      <body>
        <!-- ignore comment -->
        <svg><path d="M0 0"/></svg>
        <noscript>Enable JS</noscript>
        <h1>Starter &amp; Pro Plans</h1>
        <p>Price is &lt;$20/mo&gt; &nbsp; per seat.</p>
      </body>
    </html>
  `;
  const text = normalizeDocumentText(html);
  assert.doesNotMatch(text, /secret_js|color: red|ignore comment|Enable JS|<svg|<script/i);
  assert.match(text, /Starter & Pro Plans/);
  assert.match(text, /Price is <\$20\/mo> per seat\./);

  const fp1 = computeDocumentFingerprint(html, 6000);
  const fp2 = computeDocumentFingerprint(html, 6000);
  assert.equal(fp1.contentHash, fp2.contentHash);
  assert.match(fp1.contentHash, /^[a-f0-9]{64}$/);
  assert.ok(fp1.excerpt.length <= 6000);
});

test('unchanged baseline triggers 0 AI calls; changed baseline triggers 1 AI extraction call and formats report', async () => {
  const entries = collectMonitoredVendorUrls(verifiedFacts);
  const baseHtml = '<html><body><p>Stable official pricing $20/mo</p></body></html>';
  const changedHtml = '<html><body><p>Updated official pricing $25/mo</p></body></html>';
  const baseHash = computeDocumentFingerprint(baseHtml).contentHash;

  const targetUrl = entries[0].url;
  const baselineUrls = {};
  for (const entry of entries) {
    baselineUrls[entry.url] = { contentHash: baseHash, lastCheckedAt: '2026-11-26T02:30:00.000Z' };
  }

  let aiCalls = 0;
  const res = await runResearchMonitor({
    verifiedFacts,
    fingerprints: { schemaVersion: 1, updatedAt: '2026-11-26T02:30:00.000Z', urls: baselineUrls },
    fetchImpl: async (url) => ({
      ok: true,
      status: 200,
      async text() {
        return url === targetUrl ? changedHtml : baseHtml;
      }
    }),
    runAiPrompt: async () => {
      aiCalls++;
      return {
        ok: true,
        provider: 'gemini',
        selectedModel: 'gemini-3-5-flash-lite',
        estimatedCostMinor: 0,
        text: JSON.stringify({
          meaningfulChange: true,
          summary: 'Starter seat price increased from $20/mo to $25/mo.',
          affectedRows: ['Seat & pricing structure'],
          recommendedAction: 'Update verified-vendor-facts.json after owner review.'
        })
      };
    },
    allowLiveMonitor: true,
    allowLiveAi: true,
    now: NOW
  });

  assert.equal(res.ok, true);
  assert.equal(aiCalls, 1);
  assert.equal(res.counts.unchanged, entries.length - 1);
  assert.equal(res.counts.changed, 1);
  assert.equal(res.estimatedCostMinor, 0);
  assert.equal(res.updatedFingerprints.urls[targetUrl].contentHash, computeDocumentFingerprint(changedHtml).contentHash);

  const md = formatMonitorReportMarkdown(res);
  assert.match(md, /Starter seat price increased from \$20\/mo to \$25\/mo\./);
  assert.match(md, /\*\*estimatedCostMinor:\*\*\s*0/);
});

test('fetch errors (403/404/timeout/oversize) are captured gracefully without overwriting prior good hashes', async () => {
  const entries = collectMonitoredVendorUrls(verifiedFacts);
  const priorHash = 'a'.repeat(64);
  const baselineUrls = {};
  for (const entry of entries) {
    baselineUrls[entry.url] = { contentHash: priorHash, lastCheckedAt: '2026-11-26T02:30:00.000Z' };
  }

  const u0 = entries[0].url;
  const u1 = entries[1].url;
  const u2 = entries[2].url;
  const u3 = entries[3].url;

  const oversizeOut = await fetchVendorDocument({
    url: u3,
    maxBytes: 20,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async text() { return 'x'.repeat(100); }
    })
  });
  assert.equal(oversizeOut.ok, false);
  assert.equal(oversizeOut.errorCode, 'response_too_large');

  const res = await runResearchMonitor({
    verifiedFacts,
    fingerprints: { schemaVersion: 1, updatedAt: '2026-11-26T02:30:00.000Z', urls: baselineUrls },
    fetchImpl: async (url) => {
      if (url === u0) return { ok: false, status: 403, async text() { return 'Forbidden'; } };
      if (url === u1) return { ok: false, status: 404, async text() { return 'Not Found'; } };
      if (url === u2) {
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      if (url === u3) return { ok: true, status: 200, async text() { return 'x'.repeat(2_000_000); } };
      return { ok: true, status: 200, async text() { return '<html><body>Ok</body></html>'; } };
    },
    runAiPrompt: async () => ({ ok: true, estimatedCostMinor: 0, text: '{"meaningfulChange":false,"summary":"No diff","affectedRows":[],"recommendedAction":"None"}' }),
    allowLiveMonitor: true,
    allowLiveAi: true,
    now: NOW
  });

  assert.equal(res.ok, true);
  assert.equal(res.counts.blockedByBotProtection, 1);
  assert.equal(res.counts.fetchError, 3);
  const blockedEntry = res.results.find(r => r.url === u0);
  assert.equal(blockedEntry.status, 'blocked_by_bot_protection');
  assert.equal(blockedEntry.errorCode, 'blocked_by_bot_protection');
  assert.equal(blockedEntry.httpStatus, 403);
  assert.equal(blockedEntry.manualReviewRequired, true);
  assert.equal(res.updatedFingerprints.urls[u0].contentHash, priorHash);
  assert.equal(res.updatedFingerprints.urls[u1].contentHash, priorHash);
  assert.equal(res.updatedFingerprints.urls[u2].contentHash, priorHash);
  assert.equal(res.updatedFingerprints.urls[u3].contentHash, priorHash);
});

test('HTTP 401 and 403 are classified as blocked_by_bot_protection separate from fetch warnings in reports', async () => {
  const entries = collectMonitoredVendorUrls(verifiedFacts);
  const u401 = entries[0].url;
  const u403 = entries[1].url;
  const u404 = entries[2].url;

  const direct401 = await fetchVendorDocument({
    url: u401,
    fetchImpl: async () => ({ ok: false, status: 401, async text() { return 'Unauthorized'; } })
  });
  assert.equal(direct401.ok, false);
  assert.equal(direct401.httpStatus, 401);
  assert.equal(direct401.errorCode, 'blocked_by_bot_protection');

  const direct403 = await fetchVendorDocument({
    url: u403,
    fetchImpl: async () => ({ ok: false, status: 403, async text() { return 'Forbidden'; } })
  });
  assert.equal(direct403.ok, false);
  assert.equal(direct403.httpStatus, 403);
  assert.equal(direct403.errorCode, 'blocked_by_bot_protection');

  const res = await runResearchMonitor({
    verifiedFacts,
    fingerprints: { schemaVersion: 1, updatedAt: null, urls: {} },
    fetchImpl: async (url) => {
      if (url === u401) return { ok: false, status: 401, async text() { return 'Unauthorized'; } };
      if (url === u403) return { ok: false, status: 403, async text() { return 'Forbidden'; } };
      if (url === u404) return { ok: false, status: 404, async text() { return 'Not Found'; } };
      return { ok: true, status: 200, async text() { return '<html><body>Ok</body></html>'; } };
    },
    allowLiveMonitor: true,
    allowLiveAi: false,
    now: NOW
  });

  assert.equal(res.ok, true);
  assert.equal(res.counts.blockedByBotProtection, 2);
  assert.equal(res.counts.fetchError, 1);
  assert.equal(res.results.find(r => r.url === u401).status, 'blocked_by_bot_protection');
  assert.equal(res.results.find(r => r.url === u401).manualReviewRequired, true);
  assert.equal(res.results.find(r => r.url === u403).status, 'blocked_by_bot_protection');
  assert.equal(res.results.find(r => r.url === u403).manualReviewRequired, true);
  assert.equal(res.results.find(r => r.url === u404).status, 'fetch_error');

  const md = formatMonitorReportMarkdown(res);
  assert.match(md, /Blocked by bot protection \(manual review\):\*\* 2/);
  assert.match(md, /## Blocked by Bot Protection \(Manual Verification Required\)/);
  assert.match(md, new RegExp(u401.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(md, new RegExp(u403.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const warningsSection = md.split('## Fetch Warnings')[1] ?? '';
  assert.ok(warningsSection.includes(u404));
  assert.equal(warningsSection.includes(u401), false);
  assert.equal(warningsSection.includes(u403), false);
});

test('agent-research-monitor.mjs --dry-run runs offline and emits valid JSON with estimatedCostMinor 0', () => {
  const out = execFileSync(process.execPath, ['scripts/agent-research-monitor.mjs', '--dry-run'], {
    encoding: 'utf8',
    env: { ...process.env, STACKPILOT_ALLOW_LIVE_MONITOR: 'false', STACKPILOT_ALLOW_LIVE_AI: 'false' }
  });
  const report = JSON.parse(out);
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.ok, true);
  assert.equal(report.monitoredUrlCount, 13);
  assert.equal(report.estimatedCostMinor, 0);
});

test('agent-research-monitor.yml uses schedule, workflow_dispatch, scoped permissions, and PR flow', () => {
  const wf = readFileSync(new URL('../.github/workflows/agent-research-monitor.yml', import.meta.url), 'utf8');
  assert.match(wf, /cron:\s*'30 2 \* \* \*'/);
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /contents:\s*write/);
  assert.match(wf, /pull-requests:\s*write/);
  assert.match(wf, /gh pr create/);
  assert.doesNotMatch(wf, /git push[^\n]*\bmain\b/);
});

test('static leakage guard blocks Phase 12 monitor files and markers from dist/', () => {
  for (const path of ['research-monitor.mjs', 'agent-research-monitor.mjs', 'vendor-doc-fingerprints.json']) {
    const res = auditLocalControlPlaneExport([{ path, content: 'clean' }]);
    assert.ok(res.violations.length > 0, `Expected leakage violation for ${path}`);
  }
  const markerRes = auditLocalControlPlaneExport([{ path: 'index.html', content: 'STACKPILOT_ALLOW_LIVE_MONITOR' }]);
  assert.ok(markerRes.violations.length > 0);
});

test('runResearchMonitor wires cleanly through real executeLiveRoutedPrompt and routeAiRequest on content drift', async () => {
  const entries = collectMonitoredVendorUrls(verifiedFacts);
  const baselineUrls = {};
  const priorHash = computeDocumentFingerprint('<html><body>Old pricing</body></html>').contentHash;
  for (const entry of entries) {
    baselineUrls[entry.url] = { contentHash: priorHash, lastCheckedAt: '2026-11-26T02:30:00.000Z' };
  }

  let aiCalls = 0;
  const mockGeminiFetch = async () => {
    aiCalls++;
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      meaningfulChange: true,
                      summary: 'Pricing tier wording updated.',
                      affectedRows: ['pricing'],
                      recommendedAction: 'Review vendor pricing page.'
                    })
                  }
                ]
              }
            }
          ],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 40 }
        });
      }
    };
  };

  const adapters = {
    gemini: createGeminiFreeAdapter({ apiKey: 'test-gemini-key-123456', fetchImpl: mockGeminiFetch }),
    openai: createOpenAIFallbackAdapter({ apiKey: '', fetchImpl: mockGeminiFetch })
  };
  const registry = createFreeTierModelRegistry();

  const res = await runResearchMonitor({
    verifiedFacts,
    fingerprints: { schemaVersion: 1, updatedAt: '2026-11-26T02:30:00.000Z', urls: baselineUrls },
    fetchImpl: async (url) => {
      if (url === entries[0].url) {
        return { ok: true, status: 200, async text() { return '<html><body>Updated pricing tier $29/mo</body></html>'; } };
      }
      return { ok: true, status: 200, async text() { return '<html><body>Old pricing</body></html>'; } };
    },
    allowLiveMonitor: true,
    allowLiveAi: true,
    now: NOW,
    runAiPrompt: (request) => executeLiveRoutedPrompt({
      router: { routeAiRequest },
      adapters,
      registry,
      request: {
        taskClass: request.taskClass,
        prompt: request.prompt,
        systemPrompt: request.systemPrompt,
        requestedTokens: request.requestedTokens,
        maxOutputTokens: request.maxOutputTokens
      },
      allowLiveNetwork: true,
      env: { STACKPILOT_ALLOW_LIVE_AI: 'true' },
      now: NOW
    })
  });

  assert.equal(res.ok, true);
  assert.equal(res.counts.changed, 1);
  assert.equal(aiCalls, 1);
  const changedItem = res.results.find(r => r.status === 'changed');
  assert.equal(changedItem.aiAnalysis.meaningfulChange, true);
  assert.equal(changedItem.aiAnalysis.summary, 'Pricing tier wording updated.');
});

test('refreshVerifiedFactsCheckedAt bumps only pairs whose URLs are all unchanged (HTTP 200)', () => {
  const slugs = Object.keys(verifiedFacts);
  const unchangedSlug = slugs[0];
  const changedSlug = slugs[1];
  const errorSlug = slugs[2];

  const urlsFor = (slug) => verifiedFacts[slug].rows.flatMap((r) => [r.first.sourceUrl, r.second.sourceUrl]);
  const changedUrls = urlsFor(changedSlug);
  const errorUrls = urlsFor(errorSlug);

  const monitorResult = {
    results: [
      ...urlsFor(unchangedSlug).map((url) => ({ url, status: 'unchanged', httpStatus: 200 })),
      { url: changedUrls[0], status: 'changed', httpStatus: 200 },
      ...changedUrls.slice(1).map((url) => ({ url, status: 'unchanged', httpStatus: 200 })),
      { url: errorUrls[0], status: 'error', httpStatus: 503 },
      ...errorUrls.slice(1).map((url) => ({ url, status: 'unchanged', httpStatus: 200 }))
    ]
  };

  const originalUnchangedDate = verifiedFacts[unchangedSlug].checkedAt;
  const updated = refreshVerifiedFactsCheckedAt(verifiedFacts, monitorResult, '2026-12-19T02:30:00.000Z');

  assert.equal(updated[unchangedSlug].checkedAt, '2026-12-19');
  assert.equal(updated[changedSlug].checkedAt, verifiedFacts[changedSlug].checkedAt);
  assert.equal(updated[errorSlug].checkedAt, verifiedFacts[errorSlug].checkedAt);
  // Original input must not be mutated
  assert.equal(verifiedFacts[unchangedSlug].checkedAt, originalUnchangedDate);
  // Schema remains valid
  assert.doesNotThrow(() => validateVerifiedVendorFacts(updated));
});

test('extractOfficialVendorEmails filters third-party/noreply/privacy/assets and ranks partners/affiliates first', () => {
  const html = `
    <html>
      <body>
        <a href="mailto:hello@hubspot.com">Say hi</a>
        <a href="mailto:privacy@hubspot.com">Privacy</a>
        <a href="mailto:no-reply@hubspot.com">No reply</a>
        <a href="mailto:partners@hubspot.com?subject=Hi">Partners</a>
        <a href="mailto:affiliates@marketing.hubspot.com">Affiliates</a>
        <a href="mailto:partners@evil.example">Third party</a>
        <img src="banner@2x.png" alt="logo@hubspot.com.png" />
        <p>Write to support@hubspot.com or billing@hubspot.com or legal@hubspot.com or dpo@hubspot.com or mailer-daemon@hubspot.com.</p>
      </body>
    </html>
  `;
  const emails = extractOfficialVendorEmails(html, 'hubspot.com');
  assert.deepEqual(emails, [
    'affiliates@marketing.hubspot.com',
    'partners@hubspot.com',
    'support@hubspot.com',
    'hello@hubspot.com'
  ]);
});

test('discoverVendorContacts preserves existing verified contacts and fails closed on HTTP 403/401/network errors', async () => {
  const products = JSON.parse(readFileSync(new URL('../src/data/products.json', import.meta.url), 'utf8'));
  const baseCandidates = [
    {
      productId: 'hubspot',
      programUrl: 'https://www.hubspot.com/partners/affiliates',
      researchStatus: 'candidate',
      sourceLoggedOn: '2026-10-31',
      lastReviewedOn: '2026-11-04',
      applicationStatus: 'not-applied',
      applicationSubmittedAt: null,
      acceptedByProgram: false,
      acceptedTerms: false,
      trackingUrl: null,
      earningsReported: null,
      nextResearchAction: 'assess-eligibility',
      contactEmail: 'existing-partner@hubspot.com',
      contactEmailSourceUrl: 'https://www.hubspot.com/partners/affiliates',
      contactEmailVerified: true
    },
    {
      productId: 'pipedrive',
      programUrl: 'https://www.pipedrive.com/en/affiliate-partnership',
      researchStatus: 'candidate',
      sourceLoggedOn: '2026-10-31',
      lastReviewedOn: '2026-11-04',
      applicationStatus: 'not-applied',
      applicationSubmittedAt: null,
      acceptedByProgram: false,
      acceptedTerms: false,
      trackingUrl: null,
      earningsReported: null,
      nextResearchAction: 'assess-eligibility'
    },
    {
      productId: 'kinsta',
      programUrl: 'https://kinsta.com/affiliates/',
      researchStatus: 'candidate',
      sourceLoggedOn: '2026-10-31',
      lastReviewedOn: '2026-11-04',
      applicationStatus: 'not-applied',
      applicationSubmittedAt: null,
      acceptedByProgram: false,
      acceptedTerms: false,
      trackingUrl: null,
      earningsReported: null,
      nextResearchAction: 'check-content-depth'
    }
  ];

  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    if (url.includes('pipedrive.com/en/affiliate-partnership')) {
      return { ok: true, status: 200, async text() { return '<a href="mailto:affiliates@pipedrive.com">Join</a>'; } };
    }
    if (url.includes('kinsta.com/affiliates')) {
      return { ok: false, status: 403, async text() { return 'Forbidden'; } };
    }
    if (url.includes('kinsta.com/docs')) {
      return { ok: false, status: 401, async text() { return 'Unauthorized'; } };
    }
    throw new Error('ECONNRESET');
  };

  const result = await discoverVendorContacts({
    candidates: baseCandidates,
    products,
    verifiedVendorFacts: verifiedFacts,
    fetchImpl,
    nowIso: '2026-12-20T02:30:00.000Z'
  });

  assert.deepEqual(result.skippedVerified, ['hubspot']);
  assert.ok(requestedUrls.every(u => !u.includes('hubspot.com')), 'Must not re-fetch already verified vendor');
  assert.equal(result.discovered.length, 1);
  assert.deepEqual(result.discovered[0], {
    productId: 'pipedrive',
    contactEmail: 'affiliates@pipedrive.com',
    contactEmailSourceUrl: 'https://www.pipedrive.com/en/affiliate-partnership',
    contactEmailVerified: true
  });
  assert.deepEqual(result.notFound, ['kinsta']);
  assert.ok(result.errors.some(e => e.productId === 'kinsta' && e.httpStatus === 403));

  const updated = baseCandidates.map(c => c.productId === 'pipedrive' ? { ...c, ...result.discovered[0] } : c);
  assert.equal(validateAffiliateCandidates(updated, products, { today: '2026-12-20' }), 3);

  assert.throws(
    () => validateAffiliateCandidates([{ ...baseCandidates[1], contactEmail: 'evil@other.example', contactEmailSourceUrl: 'https://www.pipedrive.com/en/affiliate-partnership', contactEmailVerified: true }], products, { today: '2026-12-20' }),
    /contactEmail/i
  );
  assert.throws(
    () => validateAffiliateCandidates([{ ...baseCandidates[1], contactEmail: 'affiliates@pipedrive.com', contactEmailSourceUrl: 'http://www.pipedrive.com/en/affiliate-partnership', contactEmailVerified: true }], products, { today: '2026-12-20' }),
    /contactEmailSourceUrl/i
  );
  assert.throws(
    () => validateAffiliateCandidates([{ ...baseCandidates[1], contactEmail: null, contactEmailSourceUrl: null, contactEmailVerified: true }], products, { today: '2026-12-20' }),
    /Verified contact email/i
  );

  const md = formatMonitorReportMarkdown({ updatedAt: '2026-12-20T02:30:00.000Z', counts: {}, results: [] }, result);
  assert.match(md, /## Discovered Vendor Contacts/);
  assert.match(md, /pipedrive/);
  assert.doesNotMatch(md, /affiliates@pipedrive\.com/);
});
