import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  selectNextTargetForShort,
  buildShortsScriptPrompt,
  validateShortsStoryboard,
  renderSlideHtml,
  exchangeYouTubeRefreshToken,
  verifyAuthenticatedYouTubeChannel,
  fetchRecentYouTubeUploads,
  findLiveUploadedTargets,
  syncExistingUploadPrivacyStatuses,
  uploadYouTubeShort,
  validateShortsUploads,
  runYouTubeShortsAgent,
  formatShortsReportMarkdown,
  formatFailureSummaryMarkdown,
  generateTranceWavBuffer,
  buildFfmpegShortsArgs,
} from '../src/platform/agents/youtube-shorts.mjs';

import { routeAiRequest } from '../src/platform/ai/router.mjs';
import { createFreeTierModelRegistry, createGeminiFreeAdapter } from '../src/platform/ai/live-adapters.mjs';
import { executeLiveRoutedPrompt } from '../src/platform/ai/live-runner.mjs';
import { auditLocalControlPlaneExport } from '../src/lib/local-control-plane-export.mjs';
import { SITE_ORIGIN } from '../src/lib/site-origin.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

const CANONICAL_GUIDE_URL = `${SITE_ORIGIN}/guides/crm-data-export-and-portability-guide/`;

test('Shorts report exposes sanitized provider failure details', () => {
  const report = formatShortsReportMarkdown({
    status: 'ai_error',
    error: 'all_free_providers_failed: gemini/gemini-3-5-flash-lite HTTP 429 rate_limited: rate limited; gemini/gemini-3-8-flash HTTP 503 provider_unavailable: provider unavailable with [REDACTED]'
  });

  assert.match(report, /gemini.*HTTP 429.*rate_limited/);
  assert.match(report, /gemini-3-8-flash.*HTTP 503.*provider_unavailable/);
  assert.doesNotMatch(report, /AIza|sk-proj|DUMMY123/);
});

const SYNTHETIC_GUIDES = {
  schemaVersion: 1,
  guides: [
    {
      slug: 'crm-data-export-and-portability-guide',
      title: 'CRM Data Export and Portability Buyer Guide: HubSpot vs Pipedrive',
      publishedAt: '2026-11-27',
      summary: 'Comparing CRM export formats and limits using official vendor docs.',
      citations: [
        { label: 'HubSpot Export Docs', url: 'https://knowledge.hubspot.com/import-and-export/export-records' },
      ],
    },
  ],
};

const SYNTHETIC_VENDOR_FACTS = {
  'hubspot-vs-pipedrive': {
    checkedAt: '2026-11-27',
    rows: [
      {
        dimension: 'Data export',
        first: { summary: 'HubSpot CSV/XLSX export', sourceLabel: 'HubSpot', sourceUrl: 'https://knowledge.hubspot.com/import-and-export/export-records' },
        second: { summary: 'Pipedrive 50MB import/export', sourceLabel: 'Pipedrive', sourceUrl: 'https://support.pipedrive.com/en/article/how-can-i-free-up-space' },
      },
    ],
  },
};

const SYNTHETIC_EXTENDED_CATALOG = {
  schemaVersion: 1,
  comparisons: [
    {
      slug: 'hubspot-vs-zoho-crm',
      title: 'HubSpot vs Zoho CRM',
      rows: [
        {
          dimension: 'Editions',
          first: { summary: 'HubSpot tiers', sourceLabel: 'HubSpot', sourceUrl: 'https://legal.hubspot.com/hubspot-product-and-services-catalog' },
          second: { summary: 'Zoho editions', sourceLabel: 'Zoho', sourceUrl: 'https://www.zoho.com/crm/complete-feature-list.html' },
        },
      ],
    },
  ],
};

function makeValidStoryboard(overrides = {}) {
  return {
    title: 'HubSpot vs Pipedrive CRM Data Export Compared',
    description: `Compare CRM data export formats, row limits, and admin controls from official vendor docs. Read the full breakdown at ${CANONICAL_GUIDE_URL}`,
    hashtags: ['#SaaS', '#CRM', '#Shorts'],
    slides: [
      { kicker: '01 / OVERVIEW', headline: 'CRM Data Export Compared', body: 'Evaluating HubSpot and Pipedrive export formats and admin controls using official docs.' },
      { kicker: '02 / HUBSPOT', headline: 'CSV, XLS & XLSX Exports', body: 'Supports exporting records, lists, and property history with Super Admin approval gates.' },
      { kicker: '03 / PIPEDRIVE', headline: '50 MB Import & Recovery', body: 'Supports CSV/XLS/XLSX spreadsheets up to 50 MB or 50,000 rows with 30-day deal recovery.' },
      { kicker: '04 / FULL GUIDE', headline: 'Verify Specs Before Migrating', body: 'Check file limits, association exports, and backup rules before switching CRMs.' },
    ],
    ...overrides,
  };
}

// ── 1. Fail-closed default behavior ─────────────────────────────────────────

test('runYouTubeShortsAgent fails closed with live_youtube_disabled and zero AI/fetch calls', async () => {
  let aiCalled = 0;
  let fetchCalled = 0;

  const result = await runYouTubeShortsAgent({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads: { schemaVersion: 1, uploads: [] },
    siteOrigin: SITE_ORIGIN,
    runAiPrompt: async () => { aiCalled++; return '{}'; },
    fetchImpl: async () => { fetchCalled++; throw new Error('should not fetch'); },
  });

  assert.equal(result.status, 'live_youtube_disabled');
  assert.equal(result.estimatedCostMinor, 0);
  assert.equal(aiCalled, 0);
  assert.equal(fetchCalled, 0);
});

test('scripts/agent-youtube-shorts.mjs --live exits non-zero when live env flags are absent', () => {
  const cleanEnv = { ...process.env };
  delete cleanEnv.STACKPILOT_ALLOW_LIVE_YOUTUBE;
  delete cleanEnv.STACKPILOT_ALLOW_LIVE_AI;

  let exitCode = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, ['scripts/agent-youtube-shorts.mjs', '--live'], {
      cwd: root,
      env: cleanEnv,
      encoding: 'utf8',
    });
  } catch (err) {
    exitCode = err.status ?? 1;
    stderr = (err.stderr || '') + (err.stdout || '');
  }

  assert.notEqual(exitCode, 0);
  assert.match(stderr, /live_youtube_disabled/);
});

// ── 2. Target selection across guides + 16 comparisons ──────────────────────

test('selectNextTargetForShort collects guides and both legacy + extended comparisons', () => {
  const realGuides = JSON.parse(readFileSync(join(root, 'src/data/agent-buyer-guides.json'), 'utf8'));
  const realFacts = JSON.parse(readFileSync(join(root, 'src/data/verified-vendor-facts.json'), 'utf8'));
  const realExtended = JSON.parse(readFileSync(join(root, 'src/data/extended-catalog.json'), 'utf8'));

  const first = selectNextTargetForShort({
    guides: realGuides,
    comparisons: { verifiedVendorFacts: realFacts, extendedCatalog: realExtended },
    existingUploads: { schemaVersion: 1, uploads: [] },
  });
  assert.ok(first);
  assert.equal(first.targetType, 'guide');

  const pickedExt = selectNextTargetForShort({
    guides: realGuides,
    comparisons: { verifiedVendorFacts: realFacts, extendedCatalog: realExtended },
    existingUploads: { schemaVersion: 1, uploads: [] },
    preferredSlug: 'hubspot-vs-salesforce-starter',
  });
  assert.ok(pickedExt);
  assert.equal(pickedExt.targetSlug, 'hubspot-vs-salesforce-starter');
  assert.equal(pickedExt.targetType, 'comparison');
  assert.equal(pickedExt.canonicalUrl, `${SITE_ORIGIN}/compare/hubspot-vs-salesforce-starter/`);
});

test('already-uploaded slugs are skipped for automatic and explicitly requested targets', () => {
  const uploaded = {
    schemaVersion: 1,
    uploads: [{ targetSlug: 'crm-data-export-and-portability-guide' }],
  };

  const automatic = selectNextTargetForShort({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads: uploaded,
  });
  const explicitlyRepeated = selectNextTargetForShort({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads: uploaded,
    preferredSlug: 'crm-data-export-and-portability-guide',
  });

  assert.notEqual(automatic?.targetSlug, 'crm-data-export-and-portability-guide');
  assert.ok(explicitlyRepeated);
  assert.notEqual(explicitlyRepeated.targetSlug, 'crm-data-export-and-portability-guide');
});

test('live YouTube canonical URLs and exact titles prevent repeats across guides and comparisons', () => {
  const videos = [
    {
      id: 'live-guide',
      title: 'Another title #Shorts',
      description: `Watch: ${CANONICAL_GUIDE_URL}`,
    },
    {
      id: 'live-comparison',
      title: 'hubspot-vs-zoho-crm #Shorts',
      description: 'Research summary without a page link.',
    },
  ];
  const matches = findLiveUploadedTargets({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    videos,
  });

  assert.deepEqual(matches.map(item => item.targetSlug), [
    'crm-data-export-and-portability-guide',
    'hubspot-vs-zoho-crm',
  ]);
});

test('Agent 3B skips channel-live topics before AI and selects the next target', async () => {
  let promptedTarget;
  const result = await runYouTubeShortsAgent({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads: { schemaVersion: 1, uploads: [] },
    liveUploads: [{ targetSlug: 'crm-data-export-and-portability-guide' }],
    allowLiveYouTube: true,
    allowLiveAi: true,
    runAiPrompt: async request => {
      promptedTarget = request.prompt.match(/Canonical URL: (\S+)/)?.[1];
      return JSON.stringify(makeValidStoryboard());
    },
  });

  assert.equal(result.status, 'storyboard_ready');
  assert.notEqual(result.target.targetSlug, 'crm-data-export-and-portability-guide');
  assert.equal(promptedTarget, result.target.canonicalUrl);
});

test('YouTube uploads scanner follows the channel uploads playlist and reads video descriptions', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, authorization: init.headers.Authorization });
    if (parsed.pathname.endsWith('/channels')) {
      return new Response(JSON.stringify({
        items: [{ contentDetails: { relatedPlaylists: { uploads: 'uploads-list' } } }],
      }), { status: 200 });
    }
    if (parsed.pathname.endsWith('/playlistItems')) {
      return new Response(JSON.stringify({
        items: [{ contentDetails: { videoId: 'video-from-playlist' } }],
      }), { status: 200 });
    }
    if (parsed.pathname.endsWith('/videos')) {
      return new Response(JSON.stringify({
        items: [{
          id: 'video-from-playlist',
          snippet: {
            title: 'Published research #Shorts',
            description: `Read more: ${CANONICAL_GUIDE_URL}`,
            publishedAt: '2026-12-10T06:00:00Z',
          },
        }],
      }), { status: 200 });
    }
    throw new Error('Unexpected YouTube endpoint');
  };

  const videos = await fetchRecentYouTubeUploads({ accessToken: 'ya29.test-token', fetchImpl });
  assert.equal(videos.length, 1);
  assert.equal(videos[0].id, 'video-from-playlist');
  assert.equal(videos[0].description.includes(CANONICAL_GUIDE_URL), true);
  assert.ok(calls.every(call => call.url.hostname === 'www.googleapis.com'));
  assert.ok(calls.every(call => call.authorization === 'Bearer ya29.test-token'));
  assert.ok(calls.every(call => !call.url.href.includes('ya29.test-token')));
});

test('YouTube uploads scanner sanitizes OAuth scope failures', async () => {
  await assert.rejects(
    () => fetchRecentYouTubeUploads({
      accessToken: 'ya29.private-token',
      fetchImpl: async () => new Response(JSON.stringify({
        error: { code: 403, status: 'PERMISSION_DENIED', message: 'youtube.readonly scope required ya29.private-token' },
      }), { status: 403 }),
    }),
    error => {
      assert.match(error.message, /HTTP 403.*PERMISSION_DENIED/);
      assert.doesNotMatch(error.message, /private-token/);
      return true;
    },
  );
});

test('rechecks upload history after AI generation and skips a target uploaded during the call', async () => {
  const existingUploads = { schemaVersion: 1, uploads: [] };
  let uploadCalls = 0;
  const result = await runYouTubeShortsAgent({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads,
    allowLiveYouTube: true,
    allowLiveAi: true,
    runAiPrompt: async () => {
      existingUploads.uploads.push({ targetSlug: 'crm-data-export-and-portability-guide' });
      return JSON.stringify(makeValidStoryboard());
    },
    renderAndUpload: async () => {
      uploadCalls++;
      return { videoId: 'video-1', shortsUrl: 'https://youtube.com/shorts/video-1', privacyStatus: 'private' };
    },
  });

  assert.equal(result.status, 'duplicate_target_skipped');
  assert.ok(result.eligibleCount > 0);
  assert.equal(uploadCalls, 0);
});

// ── 3. Storyboard validation & HTML escaping ────────────────────────────────

test('validateShortsStoryboard enforces 4 slides, #Shorts title <= 100 chars, canonical URL, and clean hashtags', () => {
  const res = validateShortsStoryboard(makeValidStoryboard(), CANONICAL_GUIDE_URL);
  assert.equal(res.ok, true);
  assert.match(res.storyboard.title, /#Shorts$/);
  assert.ok(res.storyboard.title.length <= 100);
  assert.equal(res.storyboard.slides.length, 4);

  const missingUrl = validateShortsStoryboard(
    makeValidStoryboard({ description: 'Compare CRM export formats, row limits, and admin controls using official vendor documentation before migration.' }),
    CANONICAL_GUIDE_URL,
  );
  assert.equal(missingUrl.ok, false);
  assert.match(missingUrl.error, /description must contain canonical URL/);
});

test('validateShortsStoryboard rejects raw HTML, affiliate/UTM params, and Proxy payloads', () => {
  const htmlRes = validateShortsStoryboard(
    makeValidStoryboard({ title: 'CRM <script>alert(1)</script> Guide' }),
    CANONICAL_GUIDE_URL,
  );
  assert.equal(htmlRes.ok, false);

  const utmRes = validateShortsStoryboard(
    makeValidStoryboard({
      description: `Compare CRM data export formats at ${CANONICAL_GUIDE_URL}?utm_source=yt&ref=abc123 for full official docs.`,
    }),
    CANONICAL_GUIDE_URL,
  );
  assert.equal(utmRes.ok, false);

  const proxyPayload = new Proxy(makeValidStoryboard(), {});
  assert.throws(() => validateShortsStoryboard(proxyPayload, CANONICAL_GUIDE_URL), /plain object|Proxy/i);
});

test('runYouTubeShortsAgent appends a missing canonical URL before strict storyboard validation', async () => {
  const description = 'Compare CRM export formats, row limits, and admin controls using official vendor documentation before migration.';
  const result = await runYouTubeShortsAgent({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads: { schemaVersion: 1, uploads: [] },
    siteOrigin: SITE_ORIGIN,
    allowLiveYouTube: true,
    allowLiveAi: true,
    runAiPrompt: async () => JSON.stringify(makeValidStoryboard({ description })),
  });

  assert.equal(result.status, 'storyboard_ready');
  assert.ok(result.storyboard.description.includes(CANONICAL_GUIDE_URL));
  assert.match(result.storyboard.description, /Full comparison & calculator: https:\/\/stackpilotai\.app\/guides\/crm-data-export-and-portability-guide\/$/);
  assert.ok(result.storyboard.description.length <= 2500);
  assert.equal(validateShortsStoryboard(result.storyboard, result.target.canonicalUrl).ok, true);

  const tooLong = await runYouTubeShortsAgent({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads: { schemaVersion: 1, uploads: [] },
    siteOrigin: SITE_ORIGIN,
    allowLiveYouTube: true,
    allowLiveAi: true,
    runAiPrompt: async () => JSON.stringify(makeValidStoryboard({
      description: 'Compare CRM export formats and admin controls from official vendor documentation. '.repeat(60),
    })),
  });
  assert.equal(tooLong.status, 'storyboard_ready');
  assert.ok(tooLong.storyboard.description.length <= 2500);
  assert.ok(tooLong.storyboard.description.includes(tooLong.target.canonicalUrl));
  assert.equal(validateShortsStoryboard(tooLong.storyboard, tooLong.target.canonicalUrl).ok, true);

  const rawHtml = await runYouTubeShortsAgent({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS,
    extendedCatalog: SYNTHETIC_EXTENDED_CATALOG,
    existingUploads: { schemaVersion: 1, uploads: [] },
    siteOrigin: SITE_ORIGIN,
    allowLiveYouTube: true,
    allowLiveAi: true,
    runAiPrompt: async () => JSON.stringify(makeValidStoryboard({
      description: 'Compare CRM exports from official documentation. <script>alert(1)</script>',
    })),
  });
  assert.equal(rawHtml.status, 'invalid_ai_response');
  assert.match(rawHtml.error, /description contains HTML/);
});
test('renderSlideHtml escapes HTML injection and renders the 1080x1920 Luminous Bento brand palette', () => {
  const html = renderSlideHtml({
    slide: { kicker: '01 <script>', headline: 'Test & "Quote"', body: 'Body <img src=x onerror=alert(1)>' },
    slideIndex: 0,
    totalSlides: 4,
    brandName: 'StackPilot AI',
    siteHost: 'stackpilotai.app',
  });
  assert.ok(html.includes('#FFFFFF'));
  assert.ok(html.includes('#F8FAFC'));
  assert.ok(html.includes('#E2E8F0'));
  assert.ok(html.includes('#0F172A'));
  assert.ok(html.includes('#0F766E'));
  assert.ok(html.includes('#14B8A6'));
  assert.ok(html.includes('1080px'));
  assert.ok(html.includes('1920px'));
  assert.ok(html.includes('StackPilot AI · stackpilotai.app'));
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img '));
  assert.ok(html.includes('&lt;script&gt;'));

  const hostileProgress = renderSlideHtml({
    slide: { kicker: 'SAFE', headline: 'Safe', body: 'Safe' },
    slideIndex: '<script>alert(1)</script>',
    totalSlides: '<img src=x>',
  });
  assert.ok(!hostileProgress.includes('<script>'));
  assert.ok(!hostileProgress.includes('<img '));
});

// ── 4. OAuth & YouTube Data API v3 Resumable Uploader + SSRF + Scrubbing ─────

test('exchangeYouTubeRefreshToken and uploadYouTubeShort enforce SSRF allowlist and scrub secrets', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init?.method, headers: init?.headers });
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'ya29.mock-access-token-secret', expires_in: 3600 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (init?.method === 'POST' && url.startsWith('https://www.googleapis.com/upload/youtube/v3/videos')) {
      return new Response('', {
        status: 200,
        headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc123' },
      });
    }
    if (init?.method === 'PUT' && url === 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc123') {
      return new Response(JSON.stringify({ id: 'dQw4w9WgXcQ' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const token = await exchangeYouTubeRefreshToken({
    clientId: 'client-id-secret-123',
    clientSecret: 'client-secret-xyz-999',
    refreshToken: '1//0g-refresh-token-secret',
    fetchImpl: mockFetch,
  });
  assert.equal(token.accessToken, 'ya29.mock-access-token-secret');

  const uploaded = await uploadYouTubeShort({
    accessToken: token.accessToken,
    videoBuffer: Buffer.from('fake-mp4-bytes'),
    metadata: {
      title: 'CRM Export #Shorts',
      description: `Read more at ${CANONICAL_GUIDE_URL}`,
      hashtags: ['#SaaS', '#CRM', '#Shorts'],
    },
    privacyStatus: 'private',
    fetchImpl: mockFetch,
  });

  assert.equal(uploaded.videoId, 'dQw4w9WgXcQ');
  assert.equal(uploaded.shortsUrl, 'https://youtube.com/shorts/dQw4w9WgXcQ');
  assert.equal(uploaded.privacyStatus, 'private');
  assert.equal(calls.length, 3);

  // SSRF check: reject non-www.googleapis.com Location header
  await assert.rejects(
    () => uploadYouTubeShort({
      accessToken: 'ya29.mock-access-token-secret',
      videoBuffer: Buffer.from('fake-mp4-bytes'),
      metadata: { title: 'Test #Shorts', description: CANONICAL_GUIDE_URL, hashtags: ['#Shorts'] },
      privacyStatus: 'private',
      fetchImpl: async () => new Response('', { status: 200, headers: { Location: 'https://evil.example.com/upload' } }),
    }),
    /allowlisted|googleapis\.com/i,
  );

  // Secret scrubbing check on token exchange error
  await assert.rejects(
    async () => {
      await exchangeYouTubeRefreshToken({
        clientId: 'my-client-id-999',
        clientSecret: 'my-super-secret-value',
        refreshToken: '1//my-refresh-token-value',
        fetchImpl: async () => new Response('invalid_grant for my-super-secret-value and 1//my-refresh-token-value', { status: 400 }),
      });
    },
    (err) => {
      assert.ok(!err.message.includes('my-super-secret-value'));
      assert.ok(!err.message.includes('1//my-refresh-token-value'));
      return true;
    },
  );
});

// ── 5. Integration-seam test through REAL executeLiveRoutedPrompt + routeAiRequest ──

test('integration seam: storyboard prompt executes through real executeLiveRoutedPrompt + routeAiRequest', async () => {
  const validJson = JSON.stringify(makeValidStoryboard());
  const mockFetch = async () => new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: validJson }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 180 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

  const adapters = { gemini: createGeminiFreeAdapter({ apiKey: 'AIzaTestFakeKeyForIntegrationSeamOnly12345', fetchImpl: mockFetch }) };
  const registry = createFreeTierModelRegistry();

  const target = selectNextTargetForShort({
    guides: SYNTHETIC_GUIDES,
    comparisons: { verifiedVendorFacts: SYNTHETIC_VENDOR_FACTS, extendedCatalog: SYNTHETIC_EXTENDED_CATALOG },
    existingUploads: { schemaVersion: 1, uploads: [] },
  });
  const prompt = buildShortsScriptPrompt({ target, siteOrigin: SITE_ORIGIN });

  const routed = await executeLiveRoutedPrompt({
    router: { routeAiRequest },
    adapters,
    registry,
    request: {
      taskClass: 'editorial_draft',
      prompt,
      systemPrompt: 'Respond ONLY with valid JSON.',
      requestedTokens: 600,
      maxOutputTokens: 1024,
    },
    allowLiveNetwork: true,
    now: '2026-11-28T06:00:00.000Z',
  });

  assert.equal(routed.ok, true);
  assert.equal(routed.estimatedCostMinor, 0);
  const validated = validateShortsStoryboard(JSON.parse(routed.text), target.canonicalUrl);
  assert.equal(validated.ok, true);
});

// ── 6. CLI --dry-run, workflow contract, upload history, & static leakage guard ──

test('scripts/agent-youtube-shorts.mjs --dry-run exits 0 offline and matches agent-youtube-shorts.json', () => {
  const out = execFileSync(process.execPath, ['scripts/agent-youtube-shorts.mjs', '--dry-run'], {
    cwd: root,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(out);
  const store = JSON.parse(readFileSync(join(root, 'src/data/agent-youtube-shorts.json'), 'utf8'));

  assert.equal(parsed.status, 'dry_run');
  assert.equal(parsed.estimatedCostMinor, 0);
  assert.equal(parsed.uploadedCount, store.uploads.length);
  const loggedSlugs = store.uploads.map(upload => upload.targetSlug);
  assert.equal(new Set(loggedSlugs).size, loggedSlugs.length);
  assert.equal(typeof parsed.youtubeCredentialsConfigured, 'boolean');
  assert.equal(typeof parsed.geminiKeyConfigured, 'boolean');
  assert.ok((parsed.eligibleCount + parsed.uploadedCount) >= 18);

  const validation = validateShortsUploads(store);
  assert.deepEqual(validation.violations, []);
});

test('upload history rejects repeated target slugs', () => {
  const store = JSON.parse(readFileSync(join(root, 'src/data/agent-youtube-shorts.json'), 'utf8'));
  const duplicated = structuredClone(store);
  duplicated.uploads.push({
    ...duplicated.uploads[0],
    id: 'short-duplicate-test',
    videoId: 'duplicate-video',
    shortsUrl: 'https://youtube.com/shorts/duplicate-video',
  });

  const validation = validateShortsUploads(duplicated);
  assert.ok(validation.violations.some(violation => /duplicate targetSlug/.test(violation)));
});

test('.github/workflows/agent-youtube-shorts.yml uses node 22.23.4, rolling latest branch with force-with-lease, live flags, and never pushes to main', () => {
  const wf = readFileSync(join(root, '.github/workflows/agent-youtube-shorts.yml'), 'utf8');
  assert.match(wf, /node-version:\s*'22\.23\.4'/);
  assert.match(wf, /STACKPILOT_ALLOW_LIVE_YOUTUBE:\s*'true'/);
  assert.match(wf, /STACKPILOT_ALLOW_LIVE_AI:\s*'true'/);
  assert.match(wf, /agent\/youtube-shorts-latest/);
  assert.ok(!/git push[^\n]*\bmain\b/.test(wf));
  assert.match(wf, /set \+e[\s\S]*PUBLISHER_EXIT=\$\?[\s\S]*cat \/tmp\/youtube-shorts-report\.md >> "\$GITHUB_STEP_SUMMARY"[\s\S]*exit "\$PUBLISHER_EXIT"/);
  assert.match(wf, /gh pr merge --auto --squash --delete-branch/);
  assert.match(wf, /0 6 \* \* \*/, 'scheduled uploads run daily');
  assert.match(wf, /GH_AGENT_PAT/);
  assert.ok(wf.indexOf('git push -u --force-with-lease origin') < wf.indexOf('gh pr create'));
  assert.ok(wf.indexOf('gh pr create') < wf.indexOf('gh pr merge --auto'));
  assert.doesNotMatch(wf, /- name: Validate, test, build, and preflight/,
    'the required PR checks must run after the upload-history branch is pushed');
});

// ── 7. generateTranceWavBuffer & buildFfmpegShortsArgs unit tests ────────────

test('generateTranceWavBuffer(1) outputs a valid RIFF/WAVE 44.1kHz stereo 16-bit PCM buffer with non-zero samples', () => {
  const wav = generateTranceWavBuffer(1);
  assert.ok(Buffer.isBuffer(wav), 'output must be a Buffer');
  assert.equal(wav.length, 44 + 44100 * 4, '1s stereo 44.1kHz 16-bit WAV must be 44 + 176400 bytes');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.toString('ascii', 12, 16), 'fmt ');
  assert.equal(wav.readUInt32LE(16), 16);
  assert.equal(wav.readUInt16LE(20), 1); // PCM
  assert.equal(wav.readUInt16LE(22), 2); // stereo
  assert.equal(wav.readUInt32LE(24), 44100);
  assert.equal(wav.readUInt16LE(34), 16); // bitsPerSample
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  assert.equal(wav.readUInt32LE(40), 44100 * 4);

  let nonZeroCount = 0;
  for (let offset = 44; offset < wav.length; offset += 2) {
    if (wav.readInt16LE(offset) !== 0) nonZeroCount++;
  }
  assert.ok(nonZeroCount > 1000, 'PCM samples must be non-zero');
});

test('buildFfmpegShortsArgs rejects missing workDir, mp4Path, or audioInputPath', () => {
  assert.throws(() => buildFfmpegShortsArgs({}), /workDir is required/);
  assert.throws(() => buildFfmpegShortsArgs({ workDir: '/tmp/x' }), /mp4Path is required/);
  assert.throws(() => buildFfmpegShortsArgs({ workDir: '/tmp/x', mp4Path: '/tmp/x/s.mp4' }), /audioInputPath is required/);
});

test('buildFfmpegShortsArgs (trance WAV) uses -i <audioInputPath> with xfade and -af, never aevalsrc or anullsrc', () => {
  const args = buildFfmpegShortsArgs({
    workDir: '/tmp/sp-test',
    mp4Path: '/tmp/sp-test/short.mp4',
    audioInputPath: '/tmp/sp-test/trance-bg.wav',
  });

  assert.ok(Array.isArray(args));
  assert.ok(args.every(a => typeof a === 'string'), 'all args must be strings');

  const joined = args.join(' ');

  assert.ok(joined.includes('xfade'), 'must include xfade transition filter');
  assert.ok(joined.includes('transition=fade'), 'must use fade xfade transition');
  assert.ok(joined.includes('zoompan'), 'must include zoompan Ken Burns filter');

  assert.ok(joined.includes('-i /tmp/sp-test/trance-bg.wav'), 'must pass WAV via -i');
  assert.ok(joined.includes('-af '), 'must include -af audio filter');
  assert.ok(joined.includes('volume=0.85'), 'must set volume=0.85');
  assert.ok(joined.includes('afade=t=in'), 'must fade in audio');
  assert.ok(joined.includes('afade=t=out'), 'must fade out audio');

  assert.ok(!joined.includes('aevalsrc'), 'must NEVER use aevalsrc');
  assert.ok(!joined.includes('anullsrc'), 'must NEVER use anullsrc silence');

  assert.ok(joined.includes('libx264'), 'must encode video with libx264');
  assert.ok(joined.includes('aac'), 'must encode audio with AAC');
  assert.ok(joined.includes('192k'), 'must use 192k AAC bitrate');
  assert.ok(joined.includes('faststart'), 'must include faststart');
  assert.ok(joined.includes('[vout]'), 'must map [vout] video output label');
  assert.ok(joined.includes('4:a'), 'must map 4:a audio input stream');
  assert.equal(args[args.length - 1], '/tmp/sp-test/short.mp4', 'last arg must be mp4Path');
});

test('buildFfmpegShortsArgs (custom mp3) uses -i <audioInputPath> with xfade, never aevalsrc or anullsrc', () => {
  const args = buildFfmpegShortsArgs({
    workDir: '/tmp/sp-test',
    mp4Path: '/tmp/sp-test/short.mp4',
    audioInputPath: '/tmp/sp-test/bg.mp3',
  });

  const joined = args.join(' ');
  assert.ok(joined.includes('xfade'), 'must include xfade transition filter');
  assert.ok(joined.includes('zoompan'), 'must include zoompan Ken Burns filter');
  assert.ok(joined.includes('-i /tmp/sp-test/bg.mp3'), 'must include custom mp3 path via -i');
  assert.ok(joined.includes('volume=0.85'), 'must set volume=0.85');
  assert.ok(!joined.includes('aevalsrc'), 'must NEVER use aevalsrc');
  assert.ok(!joined.includes('anullsrc'), 'must NEVER use anullsrc silence');
});

test('buildFfmpegShortsArgs with custom slideDurSec and fps produces correct number of inputs', () => {
  const args = buildFfmpegShortsArgs({
    workDir: '/tmp/sp-test',
    mp4Path: '/tmp/sp-test/short.mp4',
    audioInputPath: '/tmp/sp-test/trance-bg.wav',
    slideDurSec: 5,
    fps: 24,
  });

  const slideRefs = args.filter(a => a.match(/slide-\d+\.png$/));
  assert.equal(slideRefs.length, 4, 'must reference exactly 4 slide PNGs');
  assert.ok(args.includes('6'), 'buffer duration should be 6s for slideDurSec=5');
});

test('auditLocalControlPlaneExport blocks youtube-shorts files and markers from dist/', () => {
  const cases = [
    { path: 'youtube-shorts.mjs', content: 'export const x = 1;' },
    { path: 'agent-youtube-shorts.mjs', content: 'export const x = 1;' },
    { path: 'agent-youtube-shorts.json', content: '{}' },
    { path: 'bundle.js', content: 'const flag = "STACKPILOT_ALLOW_LIVE_YOUTUBE";' },
  ];
  for (const c of cases) {
    const res = auditLocalControlPlaneExport([c]);
    assert.ok(res.violations.length > 0, `Expected leakage violation for ${c.path}`);
  }
});

// ── 9. Phase P1 hardening tests ────────────────────────────────────────────

test('runYouTubeShortsAgent normalizes fenced/over-length AI output and retries once on validation failure', async () => {
  let calls = 0;
  const res = await runYouTubeShortsAgent({
    guides: SYNTHETIC_GUIDES,
    verifiedVendorFacts: {},
    existingUploads: { schemaVersion: 1, uploads: [] },
    allowLiveYouTube: true,
    allowLiveAi: true,
    runAiPrompt: async () => {
      calls++;
      if (calls === 1) {
        // First response has invalid slides count (only 2 slides) to trigger 1 retry with feedback
        return '```json\n{"title":"Bad","description":"Short","hashtags":["#SaaS"],"slides":[{"kicker":"A","headline":"B","body":"C"},{"kicker":"A","headline":"B","body":"C"}]}\n```';
      }
      // Second response is fenced, missing #Shorts, missing URL, and has slightly over-limit kicker/body
      const overLongBody = 'Verify CSV export rights and seat billing rules directly on vendor documentation before signing an annual contract. '.repeat(3);
      return '```json\n' + JSON.stringify({
        title: 'CRM Data Export and Portability Guide for Small Agencies Comparing HubSpot and Pipedrive Plans Today',
        description: 'Key CRM data export and seat billing checks for small agencies evaluating CRM tools before annual commitment.',
        hashtags: ['#CRM', '#SaaS', '#Shorts'],
        slides: [
          { kicker: '01 / OVERVIEW WITH EXTRA WORDS TO EXCEED FIFTY CHARACTERS', headline: 'Check CRM Export Rights Before Signing', body: overLongBody },
          { kicker: '02 / SEATS', headline: 'Audit Inactive Licenses', body: 'Check seat minimums and renewal windows before upgrading.' },
          { kicker: '03 / PORTABILITY', headline: 'Test Full CSV Exports', body: 'Confirm deal, contact, and activity history exports cleanly.' },
          { kicker: '04 / NEXT', headline: 'Compare Vendor Docs', body: 'Review side-by-side vendor documentation snapshots on StackPilot AI.' },
        ],
      }) + '\n```';
    },
  });

  assert.equal(calls, 2, 'should retry once when first AI output fails schema validation');
  assert.equal(res.status, 'storyboard_ready');
  assert.ok(res.storyboard.title.endsWith('#Shorts'));
  assert.ok(res.storyboard.title.length <= 100);
  assert.ok(res.storyboard.description.includes(CANONICAL_GUIDE_URL));
  assert.ok(res.storyboard.slides[0].kicker.length <= 50);
  assert.ok(res.storyboard.slides[0].body.length <= 220);
});

test('syncExistingUploadPrivacyStatuses updates private -> public from live YouTube channel scan', async () => {
  const existing = {
    schemaVersion: 1,
    uploads: [
      { id: 'short-1', targetSlug: 'crm-data-export-and-portability-guide', videoId: 'vid_abc', privacyStatus: 'private' },
      { id: 'short-2', targetSlug: 'hubspot-vs-pipedrive', videoId: 'vid_def', privacyStatus: 'public' },
    ],
  };

  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('/channels?')) {
      return new Response(JSON.stringify({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'UU123' } } }] }), { status: 200 });
    }
    if (u.includes('/playlistItems?')) {
      return new Response(JSON.stringify({ items: [{ contentDetails: { videoId: 'vid_abc' } }, { contentDetails: { videoId: 'vid_def' } }] }), { status: 200 });
    }
    if (u.includes('/videos?')) {
      assert.ok(u.includes('part=snippet%2Cstatus'), 'videos scan must request snippet,status');
      return new Response(JSON.stringify({
        items: [
          { id: 'vid_abc', snippet: { title: 'Test', description: '' }, status: { privacyStatus: 'public' } },
          { id: 'vid_def', snippet: { title: 'Test 2', description: '' }, status: { privacyStatus: 'public' } },
        ],
      }), { status: 200 });
    }
    throw new Error('Unexpected URL: ' + u);
  };

  const channelVideos = await fetchRecentYouTubeUploads({ accessToken: 'tok_123', fetchImpl: mockFetch });
  const sync = syncExistingUploadPrivacyStatuses({ existingUploads: existing, channelVideos });
  assert.equal(sync.updatedCount, 1);
  assert.deepEqual(sync.updatedSlugs, ['crm-data-export-and-portability-guide']);
  assert.equal(existing.uploads[0].privacyStatus, 'public');
});

test('formatFailureSummaryMarkdown redacts secrets and records failure stage', () => {
  const md = formatFailureSummaryMarkdown('oauth_refresh', 'Token error with AIzaSecretKey123456789012345 and Bearer sk-secret-1234567890');
  assert.match(md, /\*\*Status:\*\* `failed`/);
  assert.match(md, /\*\*Stage:\*\* `oauth_refresh`/);
  assert.doesNotMatch(md, /AIzaSecretKey|sk-secret-/);
});

test('validateShortsStoryboard allows first-party YouTube UTM attribution while blocking affiliate/third-party tracking', () => {
  const validWithUtm = validateShortsStoryboard({
    title: 'CRM Data Export Guide #Shorts',
    description: `Compare CRM export rights and seat limits before signing an annual contract. Full guide: ${CANONICAL_GUIDE_URL}?utm_source=youtube&utm_medium=shorts`,
    hashtags: ['#CRM', '#SaaS', '#Shorts'],
    slides: [
      { kicker: '01 / OVERVIEW', headline: 'Check Export Rights', body: 'Review CSV export terms before signing.' },
      { kicker: '02 / SEATS', headline: 'Audit Seat Costs', body: 'Check minimum seats and renewal clauses.' },
      { kicker: '03 / DATA', headline: 'Verify Field Mapping', body: 'Confirm custom objects export cleanly.' },
      { kicker: '04 / NEXT', headline: 'Compare Docs', body: 'Read the full guide on StackPilot AI.' },
    ],
  }, CANONICAL_GUIDE_URL);
  assert.equal(validWithUtm.ok, true);

  const blockedAffiliate = validateShortsStoryboard({
    title: 'CRM Data Export Guide #Shorts',
    description: `Compare CRM export rights and seat limits before signing an annual contract. Full guide: ${CANONICAL_GUIDE_URL}?utm_source=youtube&utm_medium=shorts&ref=partner123`,
    hashtags: ['#CRM', '#SaaS', '#Shorts'],
    slides: [
      { kicker: '01 / OVERVIEW', headline: 'Check Export Rights', body: 'Review CSV export terms before signing.' },
      { kicker: '02 / SEATS', headline: 'Audit Seat Costs', body: 'Check minimum seats and renewal clauses.' },
      { kicker: '03 / DATA', headline: 'Verify Field Mapping', body: 'Confirm custom objects export cleanly.' },
      { kicker: '04 / NEXT', headline: 'Compare Docs', body: 'Read the full guide on StackPilot AI.' },
    ],
  }, CANONICAL_GUIDE_URL);
  assert.equal(blockedAffiliate.ok, false);
});

test('verifyAuthenticatedYouTubeChannel validates expectedChannelId and fails closed on mismatch or missing channel', async () => {
  const makeFetch = (payload) => async (url) => {
    const u = String(url);
    assert.ok(u.includes('https://www.googleapis.com/youtube/v3/channels?'));
    assert.ok(u.includes('part=id%2Csnippet'));
    assert.ok(u.includes('mine=true'));
    return new Response(JSON.stringify(payload), { status: 200 });
  };

  // Matching expectedChannelId passes
  const matched = await verifyAuthenticatedYouTubeChannel({
    accessToken: 'tok_secret_123',
    expectedChannelId: '  UC_EXPECTED_01  ',
    fetchImpl: makeFetch({ items: [{ id: 'UC_EXPECTED_01', snippet: { title: 'StackPilot AI' } }] }),
  });
  assert.deepEqual(matched, { channelId: 'UC_EXPECTED_01', channelTitle: 'StackPilot AI' });

  // Empty / omitted expectedChannelId passes
  const omitted = await verifyAuthenticatedYouTubeChannel({
    accessToken: 'tok_secret_123',
    expectedChannelId: '',
    fetchImpl: makeFetch({ items: [{ id: 'UC_ANY_02', snippet: { title: 'Channel Two' } }] }),
  });
  assert.deepEqual(omitted, { channelId: 'UC_ANY_02', channelTitle: 'Channel Two' });

  // Mismatched expectedChannelId fails closed without leaking tokens
  await assert.rejects(
    () => verifyAuthenticatedYouTubeChannel({
      accessToken: 'tok_secret_123',
      expectedChannelId: 'UC_EXPECTED_01',
      fetchImpl: makeFetch({ items: [{ id: 'UC_WRONG_99', snippet: { title: 'Other Channel' } }] }),
    }),
    (err) => {
      assert.match(err.message, /YouTube channel mismatch: authenticated channel does not match YOUTUBE_EXPECTED_CHANNEL_ID/);
      assert.doesNotMatch(err.message, /tok_secret_123/);
      assert.doesNotMatch(err.message, /UC_EXPECTED_01/);
      assert.doesNotMatch(err.message, /UC_WRONG_99/);
      return true;
    },
  );

  // Missing channel in API response fails closed
  await assert.rejects(
    () => verifyAuthenticatedYouTubeChannel({
      accessToken: 'tok_secret_123',
      expectedChannelId: 'UC_EXPECTED_01',
      fetchImpl: makeFetch({ items: [] }),
    }),
    /YouTube channel verification failed: no channel returned/,
  );
});
