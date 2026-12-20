#!/usr/bin/env node
/**
 * scripts/agent-youtube-shorts.mjs
 *
 * Phase 19 — Autonomous YouTube Shorts Generator & Uploader CLI
 *
 * Usage:
 *   node scripts/agent-youtube-shorts.mjs --dry-run
 *   node scripts/agent-youtube-shorts.mjs --live --write [--slug <slug>] [--report-out <path>]
 *
 * Zero new npm dependencies. Uses Node 26 built-in fetch, system Chrome/Chromium (headless),
 * and system ffmpeg. No playwright dependency.
 * Fail-closed: requires STACKPILOT_ALLOW_LIVE_YOUTUBE=true and STACKPILOT_ALLOW_LIVE_AI=true.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

// ── Flags ──────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const isLive = args.includes('--live');
const isWrite = args.includes('--write');

const slugIdx = args.indexOf('--slug');
const preferredSlug = slugIdx !== -1 && args[slugIdx + 1] ? args[slugIdx + 1] : undefined;

const reportOutIdx = args.indexOf('--report-out');
const reportOutPath = reportOutIdx !== -1 && args[reportOutIdx + 1] ? args[reportOutIdx + 1] : undefined;

const allowLiveYouTube = process.env.STACKPILOT_ALLOW_LIVE_YOUTUBE === 'true';
const allowLiveAi = process.env.STACKPILOT_ALLOW_LIVE_AI === 'true';


// ── Load data ──────────────────────────────────────────────────────────────

const guides = JSON.parse(readFileSync(join(root, 'src/data/agent-buyer-guides.json'), 'utf8'));
const verifiedVendorFacts = JSON.parse(readFileSync(join(root, 'src/data/verified-vendor-facts.json'), 'utf8'));
const extendedCatalog = JSON.parse(readFileSync(join(root, 'src/data/extended-catalog.json'), 'utf8'));
const existingUploads = JSON.parse(readFileSync(join(root, 'src/data/agent-youtube-shorts.json'), 'utf8'));

// ── Imports ────────────────────────────────────────────────────────────────

const {
  selectNextTargetForShort,
  renderSlideHtml,
  exchangeYouTubeRefreshToken,
  verifyAuthenticatedYouTubeChannel,
  fetchRecentYouTubeUploads,
  findLiveUploadedTargets,
  syncExistingUploadPrivacyStatuses,
  uploadYouTubeShort,
  resolveYouTubePrivacyStatus,
  runYouTubeShortsAgent,
  formatShortsReportMarkdown,
  formatFailureSummaryMarkdown,
  generateTranceWavBuffer,
  buildFfmpegShortsArgs,
} = await import('../src/platform/agents/youtube-shorts.mjs');

const { routeAiRequest, redactSecrets } = await import('../src/platform/ai/router.mjs');

function writeFailureSummary(outPath, stage, safeMessage) {
  if (!outPath) return;
  try {
    const md = formatFailureSummaryMarkdown(stage, redactSecrets(String(safeMessage || 'Unknown error')));
    writeFileSync(outPath, md + '\n', 'utf8');
  } catch {
    // Best-effort diagnostics write; never mask original exit code
  }
}

let privacyStatus;
try {
  privacyStatus = resolveYouTubePrivacyStatus();
} catch {
  const msg = 'Invalid STACKPILOT_YOUTUBE_PRIVACY_STATUS; expected private, unlisted, or public.';
  process.stderr.write(`[agent-youtube-shorts] ${msg}\n`);
  writeFailureSummary(reportOutPath, 'privacy_status_validation', msg);
  process.exit(1);
}
const {
  createFreeTierModelRegistry,
  createGeminiFreeAdapter,
  createOpenAIFallbackAdapter,
} = await import('../src/platform/ai/live-adapters.mjs');
const { executeLiveRoutedPrompt } = await import('../src/platform/ai/live-runner.mjs');
const { SITE_ORIGIN } = await import('../src/lib/site-origin.mjs');

// ── Dry-run mode ───────────────────────────────────────────────────────────

if (isDryRun || !isLive) {
  const uploadedSlugs = new Set((existingUploads.uploads || []).map(u => u.targetSlug));
  const guideTargets = (guides.guides || []).map(g => g.slug);
  const extTargets = (extendedCatalog.comparisons || []).map(c => c.slug).filter(Boolean);
  const comparisonTargets = [...new Set([...Object.keys(verifiedVendorFacts), ...extTargets])];
  const eligibleTargets = [
    ...guideTargets.filter(s => !uploadedSlugs.has(s)),
    ...comparisonTargets.filter(s => !uploadedSlugs.has(s)),
  ];

  const nextTarget = selectNextTargetForShort({
    guides,
    verifiedVendorFacts,
    extendedCatalog,
    existingUploads,
    preferredSlug,
    siteOrigin: SITE_ORIGIN,
  });

  const report = {
    status: 'dry_run',
    youtubeCredentialsConfigured: Boolean(
      process.env.YOUTUBE_CLIENT_ID &&
      process.env.YOUTUBE_CLIENT_SECRET &&
      process.env.YOUTUBE_REFRESH_TOKEN
    ),
    expectedChannelIdConfigured: Boolean(process.env.YOUTUBE_EXPECTED_CHANNEL_ID?.trim()),
    geminiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    eligibleCount: eligibleTargets.length,
    uploadedCount: (existingUploads.uploads || []).length,
    nextTargetSlug: nextTarget?.targetSlug || null,
    estimatedCostMinor: 0,
    _note: 'No live AI, ffmpeg, or YouTube API calls. Pass --live --write with STACKPILOT_ALLOW_LIVE_YOUTUBE=true and STACKPILOT_ALLOW_LIVE_AI=true.',
  };

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(0);
}

// ── Live mode ──────────────────────────────────────────────────────────────

const now = new Date();
const adapters = {
  gemini: createGeminiFreeAdapter({ apiKey: process.env.GEMINI_API_KEY ?? '' }),
  openai: createOpenAIFallbackAdapter({ apiKey: process.env.OPENAI_API_KEY ?? '' }),
};
const registry = createFreeTierModelRegistry();

let youtubeAccessToken;
let liveUploads = [];
let privacySync = { updatedCount: 0, updatedSlugs: [] };
if (allowLiveYouTube && allowLiveAi) {
  let auth;
  try {
    auth = await exchangeYouTubeRefreshToken({
      clientId: process.env.YOUTUBE_CLIENT_ID ?? '',
      clientSecret: process.env.YOUTUBE_CLIENT_SECRET ?? '',
      refreshToken: process.env.YOUTUBE_REFRESH_TOKEN ?? '',
    });
    youtubeAccessToken = auth.accessToken;
  } catch (err) {
    const safeErr = redactSecrets(err.message || String(err));
    process.stderr.write(`[agent-youtube-shorts] OAuth refresh failed: ${safeErr}\n`);
    writeFailureSummary(reportOutPath, 'oauth_refresh', safeErr);
    process.exit(1);
  }

  try {
    const verifiedChannel = await verifyAuthenticatedYouTubeChannel({
      accessToken: youtubeAccessToken,
      expectedChannelId: process.env.YOUTUBE_EXPECTED_CHANNEL_ID,
    });
    process.stderr.write(`[agent-youtube-shorts] Verified authenticated YouTube channel (${verifiedChannel.channelId}).\n`);
  } catch (err) {
    const safeErr = redactSecrets(err.message || String(err));
    process.stderr.write(`[agent-youtube-shorts] YouTube channel verification failed: ${safeErr}\n`);
    writeFailureSummary(reportOutPath, 'channel_verification', safeErr);
    process.exit(1);
  }

  try {
    const channelVideos = await fetchRecentYouTubeUploads({ accessToken: youtubeAccessToken });
    liveUploads = findLiveUploadedTargets({
      guides,
      verifiedVendorFacts,
      extendedCatalog,
      videos: channelVideos,
      siteOrigin: SITE_ORIGIN,
    });
    privacySync = syncExistingUploadPrivacyStatuses({ existingUploads, channelVideos });
    if (privacySync.updatedCount > 0) {
      process.stderr.write(`[agent-youtube-shorts] Synced privacyStatus for ${privacySync.updatedCount} existing upload(s): ${privacySync.updatedSlugs.join(', ')}\n`);
    }
    process.stderr.write(`[agent-youtube-shorts] Live channel scan matched ${liveUploads.length} existing target(s).\n`);
  } catch (err) {
    const safeErr = redactSecrets(err.message || String(err));
    process.stderr.write(`[agent-youtube-shorts] Live channel duplicate check failed closed: ${safeErr}\n`);
    writeFailureSummary(reportOutPath, 'channel_scan', safeErr);
    process.exit(1);
  }
}

async function runAiPrompt(request) {
  const res = await executeLiveRoutedPrompt({
    router: { routeAiRequest },
    adapters,
    registry,
    request: {
      taskClass: request.taskClass || 'editorial_draft',
      prompt: request.prompt,
      systemPrompt: request.systemPrompt,
      requestedTokens: request.requestedTokens || Math.ceil(((request.prompt?.length || 0) + (request.systemPrompt?.length || 0)) / 4) + 1024,
      maxOutputTokens: Math.max(Number(request.maxOutputTokens) || 0, 1024),
    },
    allowLiveNetwork: allowLiveAi,
    env: process.env,
    now: now.toISOString(),
  });
  if (!res.ok) {
    throw new Error(res.errorMessage || res.reason || 'live_ai_failed');
  }
  return res.text;
}

/**
 * Resolve the first available system Chrome/Chromium binary.
 * Order: CHROME_BIN env var → google-chrome → google-chrome-stable → chromium → chromium-browser
 */
function resolveChromeBin() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const candidates = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  for (const bin of candidates) {
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return bin;
  }
  throw new Error(
    'No system Chrome/Chromium binary found. Install google-chrome, chromium, or set CHROME_BIN.',
  );
}

async function renderAndUpload({ storyboard }) {
  const workDir = join(tmpdir(), 'stackpilot-short');
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const siteHost = new URL(SITE_ORIGIN).hostname;
  const chromeBin = resolveChromeBin();

  for (let i = 0; i < storyboard.slides.length; i++) {
    const html = renderSlideHtml({
      slide: storyboard.slides[i],
      slideIndex: i,
      totalSlides: storyboard.slides.length,
      brandName: 'StackPilot AI',
      siteHost,
    });
    const htmlPath = join(workDir, `slide-${i + 1}.html`);
    const pngPath = join(workDir, `slide-${i + 1}.png`);
    writeFileSync(htmlPath, html, 'utf8');
    execFileSync(chromeBin, [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      '--window-size=1080,1920',
      '--force-device-scale-factor=1',
      `--screenshot=${pngPath}`,
      pathToFileURL(htmlPath).href,
    ], { stdio: 'pipe' });
  }

  const mp4Path = join(workDir, 'short.mp4');

  // 2-tier audio: use custom MP3 if available, else write Node-synthesised 128 BPM trance WAV.
  const customMusicPath = join(root, 'scripts', 'assets', 'shorts-bg-music.mp3');
  let audioInputPath;
  if (existsSync(customMusicPath)) {
    audioInputPath = customMusicPath;
  } else {
    audioInputPath = join(workDir, 'trance-bg.wav');
    writeFileSync(audioInputPath, generateTranceWavBuffer(15.5));
  }

  const ffmpegArgs = buildFfmpegShortsArgs({ workDir, mp4Path, audioInputPath });
  execFileSync('ffmpeg', ffmpegArgs, { stdio: 'pipe' });

  const videoBuffer = readFileSync(mp4Path);
  if (typeof youtubeAccessToken !== 'string' || !youtubeAccessToken) {
    throw new Error('YouTube OAuth token unavailable after live channel check');
  }

  return uploadYouTubeShort({
    accessToken: youtubeAccessToken,
    videoBuffer,
    metadata: {
      title: storyboard.title,
      description: storyboard.description,
      hashtags: storyboard.hashtags,
    },
    privacyStatus,
  });
}

let result;
try {
  result = await runYouTubeShortsAgent({
    guides,
    existingUploads,
    liveUploads,
    verifiedVendorFacts,
    extendedCatalog,
    siteOrigin: SITE_ORIGIN,
    preferredSlug,
    runAiPrompt,
    renderAndUpload,
    allowLiveYouTube,
    allowLiveAi,
    now,
  });
} catch (err) {
  const safeErr = redactSecrets(err.message || String(err));
  process.stderr.write(`[agent-youtube-shorts] Error: ${safeErr}\n`);
  writeFailureSummary(reportOutPath, 'render_or_upload', safeErr);
  process.exit(1);
}

const markdown = formatShortsReportMarkdown(result);
process.stdout.write(markdown + '\n');
if (reportOutPath) {
  writeFileSync(reportOutPath, markdown + '\n', 'utf8');
}

if (result.status === 'live_youtube_disabled' || result.status === 'live_ai_disabled') {
  process.stderr.write(`[agent-youtube-shorts] Failed closed: ${result.status}\n`);
  process.exit(1);
}

if (result.status === 'no_eligible_targets') {
  process.stderr.write(`[agent-youtube-shorts] Status: ${result.status}\n`);
  process.exit(0);
}

if (result.status === 'ai_error' || result.status === 'invalid_ai_response') {
  process.stderr.write(`[agent-youtube-shorts] ${result.status}: ${result.error || ''}\n`);
  process.exit(1);
}

if (isWrite && (privacySync.updatedCount > 0 || (result.status === 'uploaded' && result.newUpload))) {
  if (result.status === 'uploaded' && result.newUpload) {
    existingUploads.uploads.push(result.newUpload);
    process.stderr.write(`[agent-youtube-shorts] Uploaded Short for: ${result.newUpload.targetSlug}\n`);
  }
  writeFileSync(
    join(root, 'src/data/agent-youtube-shorts.json'),
    JSON.stringify(existingUploads, null, 2) + '\n',
    'utf8',
  );
}

process.exit(0);
