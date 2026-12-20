/**
 * Phase 19 — Autonomous YouTube Shorts Generator & Uploader
 *
 * Offline-first, fail-closed storyboard builder, Luminous Bento 1080x1920
 * slide renderer, and zero-dependency YouTube Data API v3 resumable uploader.
 * Zero new npm dependencies.
 */

import { createHash } from 'node:crypto';
import { join as pathJoin, sep } from 'node:path';
import { types } from 'node:util';
import { SITE_ORIGIN } from '../../lib/site-origin.mjs';
import { redactSecrets } from '../ai/router.mjs';

const ALLOWED_OAUTH_URL = 'https://oauth2.googleapis.com/token';
const ALLOWED_UPLOAD_INIT_URL = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const ALLOWED_PRIVACY_STATUSES = Object.freeze(['private', 'unlisted', 'public']);
const ALLOWED_PRIVACY_STATUS_SET = new Set(ALLOWED_PRIVACY_STATUSES);

export function resolveYouTubePrivacyStatus(value = process.env.STACKPILOT_YOUTUBE_PRIVACY_STATUS) {
  if (value === undefined) return 'private';
  if (typeof value !== 'string' || !ALLOWED_PRIVACY_STATUS_SET.has(value)) {
    throw new TypeError('Invalid YouTube privacyStatus');
  }
  return value;
}
const TRACKING_PARAMS = new Set(['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'aff', 'affiliate', 'partner', 'click_id']);
const FABRICATED_CLAIM_RE = /\b(guaranteed\s+roi|100%\s+free\s+forever|#1\s+best|million\s+users|verified\s+traffic|monthly\s+visitors)\b/i;

function isPlainObject(val) {
  if (val === null || typeof val !== 'object' || Array.isArray(val) || types.isProxy(val)) {
    return false;
  }
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function assertPlainObject(val, label) {
  if (!isPlainObject(val)) {
    throw new Error(`${label} must be a plain object (no Proxy or prototype)`);
  }
}

function hasHtml(str) {
  return /[<>]/.test(str);
}

function hasEmail(str) {
  return /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/.test(str);
}

const ALLOWED_YOUTUBE_UTM = Object.freeze({
  utm_source: 'youtube',
  utm_medium: 'shorts',
});

function isAllowedFirstPartyYouTubeUtmUrl(url) {
  const host = url.hostname.toLowerCase();
  const siteHost = new URL(SITE_ORIGIN).hostname.toLowerCase();
  if (url.protocol !== 'https:' || (host !== siteHost && host !== 'stackpilotai.app')) {
    return false;
  }
  for (const [key] of url.searchParams.entries()) {
    if (!Object.hasOwn(ALLOWED_YOUTUBE_UTM, key)) return false;
    if (url.searchParams.get(key) !== ALLOWED_YOUTUBE_UTM[key]) return false;
  }
  return url.searchParams.has('utm_source') || url.searchParams.has('utm_medium');
}

function hasTrackingParamsInText(str, { allowYouTubeUtm = false } = {}) {
  const urlMatches = str.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  let stripped = str;
  for (const raw of urlMatches) {
    try {
      const u = new URL(raw);
      if (allowYouTubeUtm && isAllowedFirstPartyYouTubeUtmUrl(u)) {
        stripped = stripped.replace(raw, '');
        continue;
      }
      for (const key of TRACKING_PARAMS) {
        if (u.searchParams.has(key)) return true;
      }
    } catch {
      // Ignore malformed URL fragments
    }
  }
  return /[?&](?:utm_source|utm_medium|utm_campaign|ref|aff|affiliate|partner|click_id)=/i.test(stripped);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function trimToWordBoundary(str, maxLen) {
  if (str.length <= maxLen) return str;
  const cut = str.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim();
}

function stripFences(raw) {
  return String(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
}

function scrubSecrets(message, secrets = []) {
  let out = typeof message === 'string' ? message : String(message ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return redactSecrets(out);
}

function validateGoogleApisUrl(rawUrl, expectedHost) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`URL must use HTTPS: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL must not contain embedded credentials');
  }
  if (parsed.hostname.toLowerCase() !== expectedHost) {
    throw new Error(`URL host not allowlisted: ${parsed.hostname}`);
  }
  return parsed.href;
}

function buildTargetList({ guides, comparisons, verifiedVendorFacts, extendedCatalog, siteOrigin = SITE_ORIGIN }) {
  const targets = [];

  for (const guide of (guides?.guides || []).slice().sort((a, b) => a.slug.localeCompare(b.slug))) {
    const facts = (guide.sections || [])
      .slice(0, 3)
      .map(s => `${s.heading}: ${trimToWordBoundary(s.body || '', 160)}`)
      .join(' | ');
    targets.push({
      targetSlug: guide.slug,
      targetType: 'guide',
      title: guide.title || guide.slug,
      canonicalUrl: `${siteOrigin}/guides/${guide.slug}/`,
      factsSummary: facts || guide.summary || guide.title || guide.slug,
      referencedOfficialUrls: (guide.citations || []).map(c => c.url).filter(Boolean),
    });
  }

  const comparisonMap = new Map();
  const factsObj = comparisons?.verifiedVendorFacts ?? verifiedVendorFacts ?? {};
  const extObj = comparisons?.extendedCatalog ?? extendedCatalog ?? null;

  if (Array.isArray(comparisons)) {
    for (const comp of comparisons) {
      if (comp?.slug && !comparisonMap.has(comp.slug)) {
        const rows = (comp.rows || []).slice(0, 3).map(r => `${r.dimension}: ${r.first?.summary || ''} vs ${r.second?.summary || ''}`).join(' | ');
        comparisonMap.set(comp.slug, {
          targetSlug: comp.slug,
          targetType: 'comparison',
          title: comp.title || comp.slug,
          canonicalUrl: `${siteOrigin}/compare/${comp.slug}/`,
          factsSummary: rows || comp.title || comp.slug,
          referencedOfficialUrls: (comp.rows || []).flatMap(r => [r.first?.sourceUrl, r.second?.sourceUrl]).filter(Boolean),
        });
      }
    }
  } else {
    for (const slug of Object.keys(factsObj)) {
      const entry = factsObj[slug];
      const rows = (entry?.rows || []).slice(0, 3).map(r => `${r.dimension}: ${r.first?.summary || ''} vs ${r.second?.summary || ''}`).join(' | ');
      comparisonMap.set(slug, {
        targetSlug: slug,
        targetType: 'comparison',
        title: slug,
        canonicalUrl: `${siteOrigin}/compare/${slug}/`,
        factsSummary: rows || slug,
        referencedOfficialUrls: (entry?.rows || []).flatMap(r => [r.first?.sourceUrl, r.second?.sourceUrl]).filter(Boolean),
      });
    }
    for (const comp of (extObj?.comparisons || [])) {
      if (comp?.slug && !comparisonMap.has(comp.slug)) {
        const rows = (comp.rows || []).slice(0, 3).map(r => `${r.dimension}: ${r.first?.summary || ''} vs ${r.second?.summary || ''}`).join(' | ');
        comparisonMap.set(comp.slug, {
          targetSlug: comp.slug,
          targetType: 'comparison',
          title: comp.title || comp.slug,
          canonicalUrl: `${siteOrigin}/compare/${comp.slug}/`,
          factsSummary: rows || comp.title || comp.slug,
          referencedOfficialUrls: (comp.rows || []).flatMap(r => [r.first?.sourceUrl, r.second?.sourceUrl]).filter(Boolean),
        });
      }
    }
  }

  for (const slug of [...comparisonMap.keys()].sort()) {
    targets.push(comparisonMap.get(slug));
  }

  return targets;
}

// ── 1. selectNextTargetForShort ─────────────────────────────────────────────

export function selectNextTargetForShort({
  guides,
  comparisons,
  verifiedVendorFacts,
  extendedCatalog,
  existingUploads,
  liveUploads = [],
  preferredSlug,
  siteOrigin = SITE_ORIGIN,
} = {}) {
  const uploadArray = Array.isArray(existingUploads)
    ? existingUploads
    : (existingUploads?.uploads || []);
  const uploadedSlugs = new Set(uploadArray.map(u => u.targetSlug).filter(Boolean));
  for (const upload of liveUploads) {
    if (typeof upload?.targetSlug === 'string') uploadedSlugs.add(upload.targetSlug);
  }

  const targets = buildTargetList({
    guides,
    comparisons,
    verifiedVendorFacts,
    extendedCatalog,
    siteOrigin,
  });

  if (preferredSlug) {
    const preferred = targets.find(t => t.targetSlug === preferredSlug);
    if (preferred && !uploadedSlugs.has(preferredSlug)) {
      return preferred;
    }
  }

  return targets.find(t => !uploadedSlugs.has(t.targetSlug)) || null;
}

// ── 2. buildShortsScriptPrompt ──────────────────────────────────────────────

export function buildShortsScriptPrompt({ target, siteOrigin = SITE_ORIGIN }) {
  const schema = '{"title":"... #Shorts","description":"...","hashtags":["#SaaS","#CRM","#Shorts"],"slides":[{"kicker":"01 / OVERVIEW","headline":"...","body":"..."},{"kicker":"02 / KEY FACT","headline":"...","body":"..."},{"kicker":"03 / KEY FACT","headline":"...","body":"..."},{"kicker":"04 / TAKEAWAY","headline":"...","body":"..."}]}';
  const parts = [
    `Create a factual 4-slide YouTube Shorts storyboard for this ${target.targetType} page.`,
    `Title: ${target.title || target.targetSlug}`,
    `Canonical URL: ${target.canonicalUrl}`,
    `Site origin: ${siteOrigin}`,
    `Verified facts only: ${target.factsSummary || target.title || target.targetSlug}`,
    'Rules: title 15-100 chars ending with #Shorts | description 80-2500 chars MUST include the exact Canonical URL | hashtags: 3-6 clean #Hashtag items | slides: exactly 4 items, each with kicker (<=40 chars), headline (<=80 chars), body (<=220 chars) | NO HTML tags, NO affiliate/UTM params, NO fabricated pricing or traffic claims.',
    `Respond ONLY with valid JSON matching: ${schema}`,
  ];
  return parts.join(' | ').replace(/[<>\x00-\x1f\x7f]+/g, ' ').trim();
}

// ── 3. validateShortsStoryboard ─────────────────────────────────────────────

export function validateShortsStoryboard(storyboard, allowedCanonicalUrl) {
  assertPlainObject(storyboard, 'storyboard');

  const errors = [];

  // Title: 15–100 chars, auto-append #Shorts if absent while staying <= 100 chars
  if (typeof storyboard.title !== 'string' || !storyboard.title.trim()) {
    errors.push('title must be a non-empty string');
  }
  let normalizedTitle = typeof storyboard.title === 'string' ? storyboard.title.trim() : '';
  if (normalizedTitle && !/#shorts\b/i.test(normalizedTitle)) {
    const base = trimToWordBoundary(normalizedTitle, 92);
    normalizedTitle = `${base} #Shorts`;
  }
  if (normalizedTitle.length < 15 || normalizedTitle.length > 100) {
    errors.push('title must be between 15 and 100 characters');
  }
  if (hasHtml(normalizedTitle)) errors.push('title contains HTML');
  if (hasTrackingParamsInText(normalizedTitle)) errors.push('title contains tracking params');
  if (FABRICATED_CLAIM_RE.test(normalizedTitle)) errors.push('title contains fabricated claim');

  // Description: 80–2500 chars, must contain allowedCanonicalUrl
  const normalizedDesc = typeof storyboard.description === 'string' ? storyboard.description.trim() : '';
  if (normalizedDesc.length < 80 || normalizedDesc.length > 2500) {
    errors.push('description must be between 80 and 2500 characters');
  }
  if (allowedCanonicalUrl && !normalizedDesc.includes(allowedCanonicalUrl)) {
    errors.push(`description must contain canonical URL: ${allowedCanonicalUrl}`);
  }
  if (hasHtml(normalizedDesc)) errors.push('description contains HTML');
  if (hasEmail(normalizedDesc)) errors.push('description contains email address');
  if (hasTrackingParamsInText(normalizedDesc, { allowYouTubeUtm: true })) {
    errors.push('description contains tracking or affiliate params');
  }
  if (FABRICATED_CLAIM_RE.test(normalizedDesc)) errors.push('description contains fabricated claim');

  // Hashtags: 3–6 clean #Hashtag items
  const rawHashtags = storyboard.hashtags;
  const normalizedHashtags = [];
  if (!Array.isArray(rawHashtags) || rawHashtags.length < 3 || rawHashtags.length > 6) {
    errors.push('hashtags must be an array of 3-6 items');
  } else {
    for (const tag of rawHashtags) {
      if (typeof tag !== 'string' || !/^#[A-Za-z0-9_]{2,40}$/.test(tag.trim())) {
        errors.push(`invalid hashtag: ${String(tag)}`);
      } else {
        normalizedHashtags.push(tag.trim());
      }
    }
  }

  // Slides: exactly 4 slides
  const rawSlides = storyboard.slides;
  const normalizedSlides = [];
  if (!Array.isArray(rawSlides) || rawSlides.length !== 4) {
    errors.push('slides must be an array of exactly 4 items');
  } else {
    for (let i = 0; i < rawSlides.length; i++) {
      const slide = rawSlides[i];
      assertPlainObject(slide, `slides[${i}]`);
      const kicker = typeof slide.kicker === 'string' ? slide.kicker.trim() : '';
      const headline = typeof slide.headline === 'string' ? slide.headline.trim() : '';
      const body = typeof slide.body === 'string' ? slide.body.trim() : '';

      if (!kicker || kicker.length > 50) errors.push(`slides[${i}].kicker must be 1-50 chars`);
      if (!headline || headline.length > 80) errors.push(`slides[${i}].headline must be 1-80 chars`);
      if (!body || body.length > 220) errors.push(`slides[${i}].body must be 1-220 chars`);

      for (const [field, val] of [['kicker', kicker], ['headline', headline], ['body', body]]) {
        if (hasHtml(val)) errors.push(`slides[${i}].${field} contains HTML`);
        if (hasEmail(val)) errors.push(`slides[${i}].${field} contains email`);
        if (hasTrackingParamsInText(val)) errors.push(`slides[${i}].${field} contains tracking params`);
        if (FABRICATED_CLAIM_RE.test(val)) errors.push(`slides[${i}].${field} contains fabricated claim`);
      }

      normalizedSlides.push({ kicker, headline, body });
    }
  }

  if (errors.length > 0) {
    return { ok: false, error: errors.join('; ') };
  }

  return {
    ok: true,
    storyboard: {
      title: normalizedTitle,
      description: normalizedDesc,
      hashtags: normalizedHashtags,
      slides: normalizedSlides,
    },
  };
}

// ── 4. renderSlideHtml ──────────────────────────────────────────────────────

export function renderSlideHtml({
  slide,
  slideIndex = 0,
  totalSlides = 4,
  brandName = 'StackPilot AI',
  siteHost = new URL(SITE_ORIGIN).hostname,
}) {
  const safeKicker = escapeHtml(slide?.kicker || `0${slideIndex + 1} / BRIEF`);
  const safeHeadline = escapeHtml(slide?.headline || '');
  const safeBody = escapeHtml(slide?.body || '');
  const safeBrand = escapeHtml(brandName);
  const safeHost = escapeHtml(siteHost);
  const slideCount = Number.isSafeInteger(totalSlides) ? Math.max(totalSlides, 1) : 1;
  const currentSlide = Number.isSafeInteger(slideIndex)
    ? Math.min(Math.max(slideIndex + 1, 1), slideCount)
    : 1;
  const progressPct = Math.round((currentSlide / slideCount) * 100);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1080px;
    height: 1920px;
    background: #F8FAFC;
    color: #0F172A;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    overflow: hidden;
  }
  .frame {
    width: 1080px;
    height: 1920px;
    padding: 72px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 28px;
    background: #F8FAFC;
  }
  .top-bar {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .brand-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 18px;
    padding: 28px 32px;
    border: 2px solid #E2E8F0;
    border-radius: 28px;
    background: #FFFFFF;
    color: #0F172A;
    font-size: 27px;
  }
  .brand-name {
    color: #0F172A;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .brand-host {
    color: #0F766E;
    font-weight: 600;
  }
  .step-count {
    flex: 0 0 auto;
    padding: 12px 18px;
    border: 1px solid #CCFBF1;
    border-radius: 999px;
    background: #F0FDFA;
    color: #0F766E;
    font-size: 22px;
    font-weight: 700;
  }
  .progress-track {
    width: 100%;
    height: 12px;
    background: #E2E8F0;
    border-radius: 999px;
    overflow: hidden;
  }
  .progress-fill {
    width: ${progressPct}%;
    height: 100%;
    background: linear-gradient(90deg, #0F766E, #14B8A6);
  }
  .content {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-rows: 1.15fr 0.85fr;
    gap: 24px;
  }
  .headline-card {
    min-height: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 36px;
    padding: 56px;
    border: 2px solid #E2E8F0;
    border-radius: 40px;
    background: #FFFFFF;
    box-shadow: 0 18px 48px rgba(15, 23, 42, 0.055);
  }
  .detail-grid {
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.55fr) minmax(230px, 0.75fr);
    gap: 24px;
  }
  .body-card, .slide-card {
    min-width: 0;
    border: 2px solid #E2E8F0;
    border-radius: 36px;
    background: #FFFFFF;
  }
  .body-card {
    display: flex;
    align-items: flex-start;
    gap: 24px;
    padding: 42px;
  }
  .body-accent {
    flex: 0 0 12px;
    min-height: 88px;
    border-radius: 999px;
    background: linear-gradient(180deg, #14B8A6, #0F766E);
  }
  .slide-card {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 38px;
    background: #F8FAFC;
  }
  .slide-label {
    color: #0F766E;
    font-size: 23px;
    font-weight: 750;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .slide-number {
    color: #0F172A;
    font-size: 92px;
    font-weight: 750;
    letter-spacing: -0.08em;
    line-height: 0.95;
  }
  .slide-total {
    color: #475569;
    font-size: 25px;
    font-weight: 600;
  }
  .kicker {
    align-self: flex-start;
    padding: 13px 20px;
    border: 1px solid #CCFBF1;
    border-radius: 999px;
    background: #F0FDFA;
    font-size: 25px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #0F766E;
  }
  .headline {
    font-size: 78px;
    line-height: 1.08;
    font-weight: 700;
    letter-spacing: -0.055em;
    color: #0F172A;
  }
  .body {
    font-size: 39px;
    line-height: 1.38;
    color: #334155;
  }
  .footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding: 24px 30px;
    border: 2px solid #E2E8F0;
    border-radius: 26px;
    background: #FFFFFF;
    font-size: 23px;
    color: #475569;
  }
  .cta {
    color: #0F766E;
    font-weight: 600;
    text-align: right;
  }
</style>
</head>
<body>
  <main class="frame">
    <header class="top-bar">
      <div class="brand-row">
        <span><span class="brand-name">${safeBrand}</span><span> · </span><span class="brand-host">${safeHost}</span></span>
        <span class="step-count">${currentSlide} / ${slideCount}</span>
      </div>
      <div class="progress-track"><div class="progress-fill"></div></div>
    </header>
    <section class="content">
      <article class="headline-card">
        <div class="kicker">${safeKicker}</div>
        <h1 class="headline">${safeHeadline}</h1>
      </article>
      <div class="detail-grid">
        <article class="body-card">
          <span class="body-accent" aria-hidden="true"></span>
          <p class="body">${safeBody}</p>
        </article>
        <aside class="slide-card" aria-label="Slide ${currentSlide} of ${slideCount}">
          <span class="slide-label">Editorial brief</span>
          <strong class="slide-number">${String(currentSlide).padStart(2, '0')}</strong>
          <span class="slide-total">SLIDE / ${String(slideCount).padStart(2, '0')}</span>
        </aside>
      </div>
    </section>
    <footer class="footer">
      <span>Official Vendor Docs Only</span>
      <span class="cta">${safeBrand} · ${safeHost}</span>
    </footer>
  </main>
</body>
</html>`;
}

// ── 5. exchangeYouTubeRefreshToken ──────────────────────────────────────────

export async function exchangeYouTubeRefreshToken({
  clientId,
  clientSecret,
  refreshToken,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
}) {
  if (typeof clientId !== 'string' || !clientId.trim()) throw new Error('Missing YOUTUBE_CLIENT_ID');
  if (typeof clientSecret !== 'string' || !clientSecret.trim()) throw new Error('Missing YOUTUBE_CLIENT_SECRET');
  if (typeof refreshToken !== 'string' || !refreshToken.trim()) throw new Error('Missing YOUTUBE_REFRESH_TOKEN');
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function');

  const tokenUrl = validateGoogleApisUrl(ALLOWED_OAUTH_URL, 'oauth2.googleapis.com');
  const secrets = [clientId, clientSecret, refreshToken];

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  }).toString();

  let res;
  try {
    res = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`YouTube OAuth token request failed: ${scrubSecrets(err.message, secrets)}`);
  }

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`YouTube OAuth token error (${res.status}): ${scrubSecrets(text, secrets)}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('YouTube OAuth response was not valid JSON');
  }

  if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
    throw new Error('YouTube OAuth response missing access_token');
  }

  return {
    accessToken: parsed.access_token,
    expiresIn: Number(parsed.expires_in) || 3600,
  };
}

async function youtubeApiGetJson(url, accessToken, fetchImpl, timeoutMs) {
  const endpoint = validateGoogleApisUrl(url.href, 'www.googleapis.com');
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(`YouTube read request failed: ${scrubSecrets(error?.message || 'network failure', [accessToken]).slice(0, 160)}`);
  }

  const raw = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const errorCode = parsed?.error?.status || parsed?.error?.errors?.[0]?.reason || 'youtube_api_error';
    const detail = typeof parsed?.error?.message === 'string' ? parsed.error.message : 'request rejected';
    const safeDetail = scrubSecrets(detail.replace(/[\r\n\t]+/g, ' '), [accessToken]).slice(0, 120);
    throw new Error(`YouTube read request failed: HTTP ${response.status} ${String(errorCode).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48)}: ${safeDetail}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`YouTube read request failed: HTTP ${response.status} invalid_json`);
  }
  return parsed;
}

/** Verifies that the authenticated OAuth token belongs to the expected YouTube channel. */
export async function verifyAuthenticatedYouTubeChannel({
  accessToken,
  expectedChannelId,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
} = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('Missing YouTube access token');
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error('timeoutMs must be between 1 and 30000');

  const channelUrl = new URL('https://www.googleapis.com/youtube/v3/channels');
  channelUrl.search = new URLSearchParams({ part: 'id,snippet', mine: 'true', maxResults: '1' });
  const channel = await youtubeApiGetJson(channelUrl, accessToken, fetchImpl, timeoutMs);
  const actualChannelId = channel.items?.[0]?.id;
  if (typeof actualChannelId !== 'string' || !actualChannelId.trim()) {
    throw new Error('YouTube channel verification failed: no channel returned');
  }

  const normalizedExpected = typeof expectedChannelId === 'string' ? expectedChannelId.trim() : '';
  if (normalizedExpected && actualChannelId !== normalizedExpected) {
    throw new Error('YouTube channel mismatch: authenticated channel does not match YOUTUBE_EXPECTED_CHANNEL_ID');
  }

  return {
    channelId: actualChannelId,
    channelTitle: typeof channel.items?.[0]?.snippet?.title === 'string' ? channel.items[0].snippet.title : '',
  };
}

/** Reads a bounded number of recent videos from the authenticated channel's uploads playlist. */
export async function fetchRecentYouTubeUploads({
  accessToken,
  fetchImpl = globalThis.fetch,
  maxPages = 10,
  timeoutMs = 15000,
} = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('Missing YouTube access token');
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function');
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 10) throw new Error('maxPages must be between 1 and 10');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error('timeoutMs must be between 1 and 30000');

  const channelUrl = new URL('https://www.googleapis.com/youtube/v3/channels');
  channelUrl.search = new URLSearchParams({ part: 'contentDetails', mine: 'true', maxResults: '1' });
  const channel = await youtubeApiGetJson(channelUrl, accessToken, fetchImpl, timeoutMs);
  const uploadsPlaylist = channel.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (typeof uploadsPlaylist !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uploadsPlaylist)) {
    throw new Error('YouTube channel response did not include an uploads playlist');
  }

  const videoIds = [];
  let pageToken;
  for (let page = 0; page < maxPages; page++) {
    const playlistUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    playlistUrl.search = new URLSearchParams({
      part: 'contentDetails',
      playlistId: uploadsPlaylist,
      maxResults: '50',
      ...(pageToken ? { pageToken } : {}),
    });
    const pageData = await youtubeApiGetJson(playlistUrl, accessToken, fetchImpl, timeoutMs);
    for (const item of pageData.items || []) {
      const videoId = item?.contentDetails?.videoId;
      if (typeof videoId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(videoId)) videoIds.push(videoId);
    }
    pageToken = typeof pageData.nextPageToken === 'string' ? pageData.nextPageToken : undefined;
    if (!pageToken || !Array.isArray(pageData.items) || pageData.items.length === 0) break;
  }

  const videos = [];
  for (let offset = 0; offset < videoIds.length; offset += 50) {
    const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    videosUrl.search = new URLSearchParams({ part: 'snippet,status', id: videoIds.slice(offset, offset + 50).join(','), maxResults: '50' });
    const videoData = await youtubeApiGetJson(videosUrl, accessToken, fetchImpl, timeoutMs);
    for (const video of videoData.items || []) {
      if (typeof video?.id !== 'string') continue;
      const livePrivacy = typeof video.status?.privacyStatus === 'string' && ALLOWED_PRIVACY_STATUS_SET.has(video.status.privacyStatus)
        ? video.status.privacyStatus
        : null;
      videos.push(Object.freeze({
        id: video.id,
        title: typeof video.snippet?.title === 'string' ? video.snippet.title : '',
        description: typeof video.snippet?.description === 'string' ? video.snippet.description : '',
        publishedAt: typeof video.snippet?.publishedAt === 'string' ? video.snippet.publishedAt : null,
        privacyStatus: livePrivacy,
      }));
    }
  }
  return Object.freeze(videos);
}

/** Syncs live YouTube privacyStatus (e.g. private -> public) back into stored upload records. */
export function syncExistingUploadPrivacyStatuses({ existingUploads, channelVideos = [] } = {}) {
  const uploads = Array.isArray(existingUploads)
    ? existingUploads
    : (Array.isArray(existingUploads?.uploads) ? existingUploads.uploads : []);
  const byVideoId = new Map();
  for (const video of channelVideos) {
    if (video && typeof video.id === 'string' && ALLOWED_PRIVACY_STATUS_SET.has(video.privacyStatus)) {
      byVideoId.set(video.id, video.privacyStatus);
    }
  }
  const updatedSlugs = [];
  for (const item of uploads) {
    if (!item || typeof item !== 'object' || typeof item.videoId !== 'string') continue;
    const liveStatus = byVideoId.get(item.videoId);
    if (liveStatus && item.privacyStatus !== liveStatus) {
      item.privacyStatus = liveStatus;
      if (typeof item.targetSlug === 'string') updatedSlugs.push(item.targetSlug);
    }
  }
  return { updatedCount: updatedSlugs.length, updatedSlugs };
}

function normalizeTitleForMatch(value) {
  return String(value || '')
    .replace(/#shorts\b/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Maps live video canonical links or exact target titles/slugs to known guide and comparison targets. */
export function findLiveUploadedTargets({
  guides,
  verifiedVendorFacts,
  extendedCatalog,
  comparisons,
  videos = [],
  siteOrigin = SITE_ORIGIN,
} = {}) {
  const targets = buildTargetList({ guides, verifiedVendorFacts, extendedCatalog, comparisons, siteOrigin });
  const targetBySlug = new Map(targets.map(target => [target.targetSlug, target]));
  const matches = new Map();
  const expectedHost = new URL(siteOrigin).hostname.toLowerCase();

  for (const video of videos) {
    if (!video || typeof video !== 'object') continue;
    const texts = [video.description, video.title].filter(value => typeof value === 'string');
    const matchedSlugs = new Set();
    for (const text of texts) {
      for (const rawUrl of text.match(/https?:\/\/[^\s<>"')]+/gi) || []) {
        try {
          const url = new URL(rawUrl.replace(/[.,!?;:]+$/, ''));
          if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== expectedHost) continue;
          const pageMatch = url.pathname.match(/^\/(?:guides|compare)\/([A-Za-z0-9_-]{1,128})(?:\/|$)/);
          if (pageMatch && targetBySlug.has(pageMatch[1])) matchedSlugs.add(pageMatch[1]);
        } catch {
          // Ignore malformed URLs from untrusted video metadata.
        }
      }
    }
    const normalizedLiveTitle = normalizeTitleForMatch(video.title);
    if (normalizedLiveTitle) {
      for (const target of targets) {
        const title = normalizeTitleForMatch(target.title);
        const slug = normalizeTitleForMatch(target.targetSlug);
        if (normalizedLiveTitle === title || (slug.length >= 8 && normalizedLiveTitle.includes(slug))) {
          matchedSlugs.add(target.targetSlug);
        }
      }
    }
    for (const slug of matchedSlugs) {
      if (!matches.has(slug)) {
        matches.set(slug, Object.freeze({
          targetSlug: slug,
          canonicalUrl: targetBySlug.get(slug).canonicalUrl,
          videoId: typeof video.id === 'string' ? video.id : null,
        }));
      }
    }
  }
  return Object.freeze([...matches.values()]);
}

// ── 6. uploadYouTubeShort ───────────────────────────────────────────────────

export async function uploadYouTubeShort({
  accessToken,
  videoBuffer,
  metadata,
  privacyStatus,
  fetchImpl = globalThis.fetch,
  timeoutMs = 60000,
}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('Missing accessToken');
  if (!videoBuffer || !Number.isFinite(videoBuffer.byteLength) || videoBuffer.byteLength <= 0) {
    throw new Error('videoBuffer must be a non-empty Buffer or Uint8Array');
  }
  privacyStatus = resolveYouTubePrivacyStatus(privacyStatus);
  if (!ALLOWED_PRIVACY_STATUS_SET.has(privacyStatus)) {
    throw new Error(`Invalid privacyStatus: ${privacyStatus}`);
  }
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function');

  const initUrl = validateGoogleApisUrl(ALLOWED_UPLOAD_INIT_URL, 'www.googleapis.com');
  const secrets = [accessToken];

  const tags = Array.isArray(metadata?.hashtags)
    ? metadata.hashtags.map(h => String(h).replace(/^#/, '')).filter(Boolean)
    : ['Shorts'];

  const initPayload = {
    snippet: {
      title: String(metadata?.title || 'StackPilot AI #Shorts'),
      description: String(metadata?.description || ''),
      tags,
      categoryId: '28',
    },
    status: {
      privacyStatus,
      selfDeclaredMadeForKids: false,
    },
  };

  let initRes;
  try {
    initRes = await fetchImpl(initUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(videoBuffer.byteLength),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify(initPayload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`YouTube upload init failed: ${scrubSecrets(err.message, secrets)}`);
  }

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`YouTube upload init error (${initRes.status}): ${scrubSecrets(errText, secrets)}`);
  }

  const rawLocation = initRes.headers.get('location') || initRes.headers.get('Location');
  if (!rawLocation) {
    throw new Error('YouTube upload init response missing Location header');
  }
  const uploadUrl = validateGoogleApisUrl(rawLocation, 'www.googleapis.com');

  let uploadRes;
  try {
    uploadRes = await fetchImpl(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(videoBuffer.byteLength),
      },
      body: videoBuffer,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`YouTube video stream upload failed: ${scrubSecrets(err.message, secrets)}`);
  }

  const uploadText = await uploadRes.text();
  if (!uploadRes.ok) {
    throw new Error(`YouTube video upload error (${uploadRes.status}): ${scrubSecrets(uploadText, secrets)}`);
  }

  let uploaded;
  try {
    uploaded = JSON.parse(uploadText);
  } catch {
    throw new Error('YouTube upload response was not valid JSON');
  }

  if (typeof uploaded.id !== 'string' || !uploaded.id) {
    throw new Error('YouTube upload response missing video id');
  }

  return {
    videoId: uploaded.id,
    shortsUrl: `https://youtube.com/shorts/${uploaded.id}`,
    privacyStatus,
  };
}

// ── 7. validateShortsUploads ────────────────────────────────────────────────

export function validateShortsUploads(data, allowedCanonicalUrls = null) {
  assertPlainObject(data, 'data');
  const violations = [];

  if (data.schemaVersion !== 1) violations.push('schemaVersion must be 1');
  if (!Array.isArray(data.uploads)) {
    violations.push('uploads must be an array');
    return { violations };
  }

  const allowedCanon = allowedCanonicalUrls ? new Set(allowedCanonicalUrls) : null;
  const seenTargetSlugs = new Set();

  for (let i = 0; i < data.uploads.length; i++) {
    const item = data.uploads[i];
    assertPlainObject(item, `uploads[${i}]`);
    const prefix = `uploads[${i}] (${item.id || 'unknown'})`;

    if (typeof item.id !== 'string' || !item.id) violations.push(`${prefix}: missing id`);
    if (typeof item.targetSlug !== 'string' || !item.targetSlug) {
      violations.push(`${prefix}: missing targetSlug`);
    } else if (seenTargetSlugs.has(item.targetSlug)) {
      violations.push(`${prefix}: duplicate targetSlug`);
    } else {
      seenTargetSlugs.add(item.targetSlug);
    }
    if (!['guide', 'comparison'].includes(item.targetType)) violations.push(`${prefix}: invalid targetType`);

    if (typeof item.canonicalUrl !== 'string' || !item.canonicalUrl.startsWith('https://')) {
      violations.push(`${prefix}: canonicalUrl must be HTTPS`);
    } else if (hasTrackingParamsInText(item.canonicalUrl)) {
      violations.push(`${prefix}: canonicalUrl has tracking params`);
    } else if (allowedCanon && !allowedCanon.has(item.canonicalUrl)) {
      violations.push(`${prefix}: canonicalUrl not allowlisted`);
    }

    if (typeof item.title !== 'string' || item.title.length < 15 || item.title.length > 100) {
      violations.push(`${prefix}: invalid title`);
    }
    if (!Array.isArray(item.hashtags) || item.hashtags.length < 1 || item.hashtags.some(h => typeof h !== 'string' || !h.startsWith('#'))) {
      violations.push(`${prefix}: invalid hashtags`);
    }
    if (typeof item.videoId !== 'string' || !item.videoId) violations.push(`${prefix}: missing videoId`);
    if (item.shortsUrl !== `https://youtube.com/shorts/${item.videoId}`) {
      violations.push(`${prefix}: shortsUrl mismatch`);
    }
    if (!ALLOWED_PRIVACY_STATUS_SET.has(item.privacyStatus)) {
      violations.push(`${prefix}: invalid privacyStatus`);
    }
    if (typeof item.uploadedAt !== 'string' || isNaN(Date.parse(item.uploadedAt))) {
      violations.push(`${prefix}: invalid uploadedAt`);
    }
    if (item.estimatedCostMinor !== 0) {
      violations.push(`${prefix}: estimatedCostMinor must be 0`);
    }
  }

  return { violations };
}

// ── 8. runYouTubeShortsAgent ────────────────────────────────────────────────

function appendCanonicalUrlToDescription(storyboard, canonicalUrl) {
  if (!isPlainObject(storyboard) || typeof storyboard.description !== 'string' ||
      typeof canonicalUrl !== 'string' || !canonicalUrl || hasHtml(canonicalUrl)) {
    return storyboard;
  }
  if (storyboard.description.includes(canonicalUrl)) return storyboard;

  let canonical;
  try {
    canonical = new URL(canonicalUrl);
  } catch {
    return storyboard;
  }
  if (canonical.protocol !== 'https:' || canonical.username || canonical.password) return storyboard;

  const suffix = `\n\nFull comparison & calculator: ${canonicalUrl}`;
  const maxPrefixLength = 2500 - suffix.length;
  if (maxPrefixLength < 0) return storyboard;
  const description = trimToWordBoundary(storyboard.description, maxPrefixLength).trimEnd() + suffix;
  return { ...storyboard, description };
}

function parseJsonWithFences(rawText) {
  const cleaned = stripFences(rawText);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Response is not valid JSON');
  }
}

export function normalizeAiStoryboard(storyboard, target) {
  if (!isPlainObject(storyboard)) return storyboard;
  const out = { ...storyboard };

  if (typeof out.title === 'string') {
    let title = out.title.trim();
    if (title && !/#shorts\b/i.test(title)) {
      title = `${trimToWordBoundary(title, 92)} #Shorts`;
    } else if (title.length > 100) {
      const withoutTag = title.replace(/\s*#shorts\b/gi, '').trim();
      title = `${trimToWordBoundary(withoutTag, 92)} #Shorts`;
    }
    out.title = title;
  }

  if (typeof out.description === 'string') {
    let desc = out.description.trim();
    if (desc.length > 2500) {
      desc = trimToWordBoundary(desc, 2500);
    }
    out.description = desc;
  }

  const withUrl = appendCanonicalUrlToDescription(out, target?.canonicalUrl);

  if (Array.isArray(withUrl.slides)) {
    withUrl.slides = withUrl.slides.map((slide) => {
      if (!isPlainObject(slide)) return slide;
      return {
        ...slide,
        kicker: typeof slide.kicker === 'string' ? trimToWordBoundary(slide.kicker.trim(), 50) : slide.kicker,
        headline: typeof slide.headline === 'string' ? trimToWordBoundary(slide.headline.trim(), 80) : slide.headline,
        body: typeof slide.body === 'string' ? trimToWordBoundary(slide.body.trim(), 220) : slide.body,
      };
    });
  }

  return withUrl;
}

export function formatFailureSummaryMarkdown(stage, safeMessage) {
  const cleanStage = String(stage || 'unknown').replace(/[`\r\n]+/g, ' ').trim();
  const cleanMessage = scrubSecrets(String(safeMessage || 'Unknown failure'));
  return [
    '## Agent 3B — YouTube Shorts Publisher Report',
    '',
    '**Status:** `failed`',
    `**Stage:** \`${cleanStage}\``,
    `**Estimated cost:** 0 minor units`,
    '',
    `**Error:** ${cleanMessage}`,
  ].join('\n');
}

export async function runYouTubeShortsAgent({
  guides,
  verifiedVendorFacts,
  extendedCatalog = null,
  existingUploads,
  liveUploads = [],
  siteOrigin = SITE_ORIGIN,
  preferredSlug,
  runAiPrompt,
  renderAndUpload,
  allowLiveYouTube = false,
  allowLiveAi = false,
  now = new Date(),
} = {}) {
  const uploadArray = Array.isArray(existingUploads)
    ? existingUploads
    : (existingUploads?.uploads || []);
  const uploadedSlugs = new Set(uploadArray.map(u => u.targetSlug).filter(Boolean));
  for (const upload of liveUploads) {
    if (typeof upload?.targetSlug === 'string') uploadedSlugs.add(upload.targetSlug);
  }
  const targets = buildTargetList({ guides, verifiedVendorFacts, extendedCatalog, siteOrigin });
  const eligibleTargets = targets.map(t => t.targetSlug).filter(s => !uploadedSlugs.has(s));

  const baseResult = {
    eligibleTargets,
    eligibleCount: eligibleTargets.length,
    uploadedCount: uploadArray.length,
    liveDuplicateCount: liveUploads.length,
    nextTargetSlug: eligibleTargets[0] || null,
    estimatedCostMinor: 0,
  };

  if (!allowLiveYouTube) {
    return { ...baseResult, status: 'live_youtube_disabled' };
  }
  if (!allowLiveAi) {
    return { ...baseResult, status: 'live_ai_disabled' };
  }

  const target = selectNextTargetForShort({
    guides,
    verifiedVendorFacts,
    extendedCatalog,
    existingUploads,
    liveUploads,
    preferredSlug,
    siteOrigin,
  });

  if (!target) {
    return { ...baseResult, status: 'no_eligible_targets', nextTargetSlug: null };
  }

  const prompt = buildShortsScriptPrompt({ target, siteOrigin });
  const systemPrompt = 'You draft factual 4-slide YouTube Shorts storyboards for a software comparison website. Respond ONLY with valid JSON.';

  let validation = null;
  let lastError = 'invalid_ai_response';

  for (let attempt = 0; attempt < 2; attempt++) {
    const attemptPrompt = attempt === 0
      ? prompt
      : `${prompt} | Previous output failed validation (${lastError}). Fix those exact issues and respond ONLY with valid JSON.`;

    let rawText;
    try {
      rawText = await runAiPrompt({
        taskClass: 'editorial_draft',
        prompt: attemptPrompt,
        systemPrompt,
        maxOutputTokens: 1024,
        estimatedCostMinor: 0,
      });
    } catch (err) {
      return {
        ...baseResult,
        status: 'ai_error',
        error: `AI call failed: ${scrubSecrets(err.message)}`,
      };
    }

    let parsed;
    try {
      parsed = parseJsonWithFences(rawText);
    } catch (err) {
      lastError = `JSON parse error: ${err.message}`;
      continue;
    }

    const normalized = normalizeAiStoryboard(parsed, target);
    const check = validateShortsStoryboard(normalized, target.canonicalUrl);
    if (check.ok) {
      validation = check;
      break;
    }
    lastError = check.error;
  }

  if (!validation) {
    return {
      ...baseResult,
      status: 'invalid_ai_response',
      error: lastError,
    };
  }

  const currentUploadedSlugs = new Set([
    ...uploadArray.map(upload => upload?.targetSlug).filter(Boolean),
    ...liveUploads.map(upload => upload?.targetSlug).filter(Boolean),
  ]);
  if (currentUploadedSlugs.has(target.targetSlug)) {
    const stillEligible = targets.map(item => item.targetSlug).filter(slug => !currentUploadedSlugs.has(slug));
    return {
      ...baseResult,
      status: 'duplicate_target_skipped',
      eligibleTargets: stillEligible,
      eligibleCount: stillEligible.length,
      uploadedCount: uploadArray.length,
      nextTargetSlug: stillEligible[0] || null,
    };
  }

  if (typeof renderAndUpload !== 'function') {
    return {
      ...baseResult,
      status: 'storyboard_ready',
      nextTargetSlug: target.targetSlug,
      target,
      storyboard: validation.storyboard,
    };
  }

  const uploadResult = await renderAndUpload({
    target,
    storyboard: validation.storyboard,
  });

  const uploadedAt = now.toISOString();
  const id = 'short-' + createHash('sha256')
    .update(`${target.targetSlug}:${uploadedAt}`)
    .digest('hex')
    .slice(0, 12);

  const newUpload = {
    id,
    targetSlug: target.targetSlug,
    targetType: target.targetType,
    canonicalUrl: target.canonicalUrl,
    title: validation.storyboard.title,
    hashtags: validation.storyboard.hashtags,
    videoId: uploadResult.videoId,
    shortsUrl: uploadResult.shortsUrl,
    privacyStatus: uploadResult.privacyStatus,
    uploadedAt,
    estimatedCostMinor: 0,
  };

  return {
    ...baseResult,
    status: 'uploaded',
    nextTargetSlug: target.targetSlug,
    storyboard: validation.storyboard,
    newUpload,
  };
}

// ── 9. generateTranceWavBuffer ──────────────────────────────────────────────
//
// Pure, zero-dependency 44.1 kHz 16-bit stereo PCM WAV synthesizer generating
// an energetic 128 BPM copyright-free progressive trance backing track:
//   - 4-on-the-floor pitch-swept kick drum (150 Hz -> 48 Hz every 0.46875 s)
//   - Offbeat driving bass pulse + lush Am-F-C-G minor-key pad
//   - Crisp 16th-note trance arpeggio plucks + subtle stereo shimmer
//   - Peak-normalized cleanly so it never clips.

export function generateTranceWavBuffer(durationSec = 15.5, sampleRate = 44100) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('durationSec must be a positive finite number');
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error('sampleRate must be a positive finite number');
  }

  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const numSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const dataByteLength = numSamples * blockAlign;

  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);

  const bpm = 128;
  const beatDur = 60 / bpm; // 0.46875 s
  const sixteenthDur = beatDur / 4; // 0.1171875 s
  const barDur = beatDur * 4; // 1.875 s

  // Am - F - C - G chord progression
  const chords = [
    { bass: 110.0, pad: [220.0, 261.63, 329.63], arp: [440.0, 523.25, 659.25, 880.0] },
    { bass: 87.31, pad: [174.61, 220.0, 261.63], arp: [349.23, 440.0, 523.25, 698.46] },
    { bass: 130.81, pad: [261.63, 329.63, 392.0], arp: [523.25, 659.25, 783.99, 1046.5] },
    { bass: 98.0, pad: [196.0, 246.94, 293.66], arp: [392.0, 493.88, 587.33, 783.99] },
  ];
  const arpPattern = [0, 1, 2, 3, 2, 1, 3, 2];
  const twoPi = 2 * Math.PI;

  let peak = 0;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const barIdx = Math.floor(t / barDur) % chords.length;
    const chord = chords[barIdx];

    const beatPos = t % beatDur;
    const sixteenthIdx = Math.floor(t / sixteenthDur);
    const sixteenthPos = t - sixteenthIdx * sixteenthDur;

    // 1. 4-on-the-floor pitch-swept kick (150 Hz -> 48 Hz)
    const kickPhase = twoPi * (48 * beatPos + (102 / 38) * (1 - Math.exp(-38 * beatPos)));
    const kickEnv = Math.min(1, beatPos / 0.002) * Math.exp(-11 * beatPos);
    const kick = 0.62 * Math.sin(kickPhase) * kickEnv;

    // 2. Sidechain-pumped offbeat driving bass pulse
    const sidechain = Math.min(1, Math.max(0.08, (beatPos - 0.04) / 0.14));
    const offbeatPhase = beatPos / beatDur;
    const bassPulse = offbeatPhase > 0.35 ? Math.exp(-7 * (offbeatPhase - 0.35)) : 0.25;
    const bw = twoPi * chord.bass * t;
    const bassHarmonics = Math.sin(bw) + 0.42 * Math.sin(2 * bw) + 0.2 * Math.sin(3 * bw);
    const bass = 0.26 * bassHarmonics * sidechain * bassPulse;

    // 3. Lush minor-key detuned stereo pad
    let padL = 0;
    let padR = 0;
    for (let p = 0; p < chord.pad.length; p++) {
      const f = chord.pad[p];
      padL += Math.sin(twoPi * (f * 0.996) * t) + 0.25 * Math.sin(twoPi * (f * 2 * 0.997) * t);
      padR += Math.sin(twoPi * (f * 1.004) * t) + 0.25 * Math.sin(twoPi * (f * 2 * 1.003) * t);
    }
    const padGain = 0.075 * (0.45 + 0.55 * sidechain);
    padL *= padGain;
    padR *= padGain;

    // 4. Crisp 16th-note trance arpeggio plucks + stereo shimmer
    const arpFreq = chord.arp[arpPattern[sixteenthIdx % arpPattern.length]];
    const arpEnv = Math.min(1, sixteenthPos / 0.002) * Math.exp(-22 * sixteenthPos);
    const aw = twoPi * arpFreq * t;
    const arpTone = 0.22 * (Math.sin(aw) + 0.38 * Math.sin(2 * aw) + 0.16 * Math.sin(3 * aw)) * arpEnv;
    const pan = sixteenthIdx % 2 === 0 ? 0.68 : 0.32;
    const shimmer = 0.03 * Math.sin(twoPi * (arpFreq * 2) * t) * arpEnv;

    const l = kick + bass + padL + arpTone * (1 - pan * 0.5) + shimmer;
    const r = kick + bass + padR + arpTone * (0.5 + pan * 0.5) - shimmer;

    left[i] = l;
    right[i] = r;

    const absL = Math.abs(l);
    const absR = Math.abs(r);
    if (absL > peak) peak = absL;
    if (absR > peak) peak = absR;
  }

  const normScale = peak > 0 ? 0.89 / peak : 1;
  const buf = Buffer.alloc(44 + dataByteLength);

  // RIFF / WAVE header
  buf.write('RIFF', 0, 4, 'ascii');
  buf.writeUInt32LE(36 + dataByteLength, 4);
  buf.write('WAVE', 8, 4, 'ascii');
  buf.write('fmt ', 12, 4, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 4, 'ascii');
  buf.writeUInt32LE(dataByteLength, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const sL = Math.max(-1, Math.min(1, left[i] * normScale));
    const sR = Math.max(-1, Math.min(1, right[i] * normScale));
    buf.writeInt16LE(Math.round(sL * 32767), offset);
    buf.writeInt16LE(Math.round(sR * 32767), offset + 2);
    offset += 4;
  }

  return buf;
}

// ── 10. buildFfmpegShortsArgs ───────────────────────────────────────────────
//
// Returns an ffmpeg argv array (without the leading 'ffmpeg' binary name) that:
//   - Applies a smooth Ken Burns slow-zoom on each 1080×1920 slide (4 s each)
//   - Cross-fades adjacent slides with a 0.35 s xfade/fade transition (~15.65 s total)
//   - Reads audio from `audioInputPath` (either custom .mp3 or generated trance-bg.wav)
//     via `-i <audioInputPath>` with `-af` volume + fade-in/fade-out (never aevalsrc/anullsrc)
//
// This function is pure (no I/O) so it can be unit-tested offline.

export function buildFfmpegShortsArgs({
  workDir,
  mp4Path,
  audioInputPath,
  slideDurSec = 4,
  fps = 30,
} = {}) {
  if (!workDir || typeof workDir !== 'string') throw new Error('workDir is required');
  if (!mp4Path || typeof mp4Path !== 'string') throw new Error('mp4Path is required');
  if (!audioInputPath || typeof audioInputPath !== 'string') throw new Error('audioInputPath is required');

  const n = 4; // number of slides — fixed by storyboard schema
  const xfadeDur = 0.35; // seconds for each crossfade

  // Total video duration: n slides × slideDurSec, minus (n-1) overlaps of xfadeDur
  const totalDurSec = n * slideDurSec - (n - 1) * xfadeDur; // ≈ 15.65 s at defaults

  // ── Video inputs ────────────────────────────────────────────────────────────
  // Each PNG is looped for slideDurSec + a small buffer so xfade never runs out of frames.
  const bufSec = slideDurSec + 1;
  const inputs = [];
  for (let i = 1; i <= n; i++) {
    inputs.push('-loop', '1', '-t', String(bufSec), '-i', pathJoin(workDir, `slide-${i}.png`));
  }

  // ── Audio input (index n = 4) ───────────────────────────────────────────────
  // Loop custom MP3 or generated WAV so it always covers totalDurSec; -t trims output.
  inputs.push('-stream_loop', '-1', '-i', audioInputPath);

  // ── video filter_complex ────────────────────────────────────────────────────
  const zoomStep = (0.05 / (slideDurSec * fps)).toFixed(8);
  const zoomExpr = `zoom+${zoomStep}`;
  const zpFrames = slideDurSec * fps + fps;
  const zpFilter = `zoompan=z='min(${zoomExpr},1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${zpFrames}:s=1080x1920:fps=${fps}`;
  const scaleFilter = `scale=1080:1920:flags=lanczos,format=yuv420p,setpts=PTS-STARTPTS`;

  const filterParts = [];
  for (let i = 0; i < n; i++) {
    filterParts.push(`[${i}:v]${zpFilter},${scaleFilter}[v${i}]`);
  }

  let prevLabel = 'v0';
  for (let i = 1; i < n; i++) {
    const offset = (i * slideDurSec - i * xfadeDur).toFixed(4);
    const outLabel = i < n - 1 ? `xf${i}` : 'vout';
    filterParts.push(`[${prevLabel}][v${i}]xfade=transition=fade:duration=${xfadeDur}:offset=${offset}[${outLabel}]`);
    prevLabel = outLabel;
  }

  const filterComplex = filterParts.join('; ');
  const fadeOutStart = Math.max(0, totalDurSec - 1.5).toFixed(3);
  const audioFilter = `volume=0.85,afade=t=in:st=0:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.5`;

  return [
    '-y',
    ...inputs,
    '-filter_complex', filterComplex,
    '-map', '[vout]',
    '-map', `${n}:a`,
    '-af', audioFilter,
    '-t', totalDurSec.toFixed(3),
    '-c:v', 'libx264',
    '-r', String(fps),
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', '+faststart',
    mp4Path,
  ];
}

// ── 11. formatShortsReportMarkdown ──────────────────────────────────────────

export function formatShortsReportMarkdown(result) {
  const lines = [
    '## Agent 3B — YouTube Shorts Publisher Report',
    '',
    `**Status:** \`${result.status}\``,
    `**Eligible targets:** ${result.eligibleCount ?? (result.eligibleTargets || []).length}`,
    `**Uploaded Shorts:** ${result.uploadedCount ?? 0}`,
    `**Already live on YouTube (matched topics):** ${result.liveDuplicateCount ?? 0}`,
    `**Next target:** ${result.nextTargetSlug || 'none'}`,
    `**Estimated cost:** ${result.estimatedCostMinor ?? 0} minor units`,
    '',
  ];

  if (result.newUpload) {
    lines.push('### Uploaded Short', '');
    lines.push(`- **targetSlug:** \`${result.newUpload.targetSlug}\``);
    lines.push(`- **title:** ${result.newUpload.title}`);
    lines.push(`- **shortsUrl:** ${result.newUpload.shortsUrl}`);
    lines.push(`- **privacyStatus:** \`${result.newUpload.privacyStatus}\``);
    lines.push(`- **hashtags:** ${(result.newUpload.hashtags || []).join(' ')}`);
    lines.push(`- **uploadedAt:** ${result.newUpload.uploadedAt}`);
    lines.push('');
  }

  if (result.error) {
    lines.push(`**Error:** ${scrubSecrets(String(result.error))}`);
  }

  return lines.join('\n');
}
