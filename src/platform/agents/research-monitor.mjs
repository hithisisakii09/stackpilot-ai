import { createHash } from 'node:crypto';
import { SITE_ORIGIN } from '../../lib/site-origin.mjs';
import { validateVerifiedVendorFacts } from '../../lib/verified-vendor-facts.mjs';
import { collectAllowedOfficialUrls } from './vendor-outreach.mjs';

const VENDOR_DOMAIN_BY_ID = Object.freeze({
  hubspot: 'hubspot.com',
  pipedrive: 'pipedrive.com',
  semrush: 'semrush.com',
  ahrefs: 'ahrefs.com',
  kinsta: 'kinsta.com',
  cloudways: 'cloudways.com'
});

const IGNORED_EMAIL_LOCALS = new Set([
  'noreply',
  'no-reply',
  'donotreply',
  'privacy',
  'legal',
  'security',
  'abuse',
  'dpo',
  'gdpr',
  'billing',
  'postmaster',
  'webmaster',
  'mailer-daemon'
]);

const EMAIL_PRIORITY_PREFIXES = Object.freeze([
  'affiliate',
  'affiliates',
  'partner',
  'partners',
  'partnerships',
  'press',
  'media',
  'contact',
  'support',
  'hello'
]);

const ASSET_EXTENSION_PATTERN = /\.(?:png|jpe?g|gif|svg|webp|ico|css|js|mjs|woff2?|ttf|eot|pdf|zip|json|xml|map)$/i;
const EMAIL_SCAN_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const MAILTO_SCAN_PATTERN = /mailto:([^"'?\s<>]+)/gi;

const OFFICIAL_VENDOR_DOMAINS = Object.freeze([
  'hubspot.com',
  'pipedrive.com',
  'semrush.com',
  'ahrefs.com',
  'kinsta.com',
  'cloudways.com'
]);

const TRACKING_PARAMS = new Set(['ref', 'aff', 'affiliate', 'partner', 'via']);
const USER_AGENT = `StackPilot-Research-Monitor/1.0 (+${SITE_ORIGIN}/)`;
const DEFAULT_MAX_BYTES = 1_000_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_REDIRECT_HOPS = 3;

function assertAllowedVendorUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048) {
    throw new Error('Invalid vendor documentation URL');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid vendor documentation URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Vendor documentation URL must use HTTPS');
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new Error('Vendor documentation URL must not embed credentials or non-standard port');
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = OFFICIAL_VENDOR_DOMAINS.some(d => host === d || host.endsWith('.' + d));
  if (!allowed) {
    throw new Error(`Vendor URL domain is not allowlisted: ${host}`);
  }
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (TRACKING_PARAMS.has(lower) || lower.startsWith('utm_')) {
      throw new Error('Vendor URL must not include tracking or referral query parameters');
    }
  }
  return parsed.href;
}

/**
 * Extracts, validates, deduplicates, and sorts all monitored official vendor URLs from verified-vendor-facts.json.
 */
export function collectMonitoredVendorUrls(verifiedFacts) {
  const validated = validateVerifiedVendorFacts(verifiedFacts, { today: '9999-12-31' });
  const byUrl = new Map();

  for (const [slug, pair] of Object.entries(validated)) {
    for (const row of pair.rows) {
      for (const vendorKey of ['first', 'second']) {
        const entry = row[vendorKey];
        const normalizedUrl = assertAllowedVendorUrl(entry.sourceUrl);
        if (!byUrl.has(normalizedUrl)) {
          byUrl.set(normalizedUrl, []);
        }
        byUrl.get(normalizedUrl).push(Object.freeze({
          slug,
          vendorKey,
          dimension: row.dimension,
          summary: entry.summary,
          sourceLabel: entry.sourceLabel
        }));
      }
    }
  }

  return Object.freeze(
    [...byUrl.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([url, references]) => Object.freeze({ url, references: Object.freeze(references) }))
  );
}

function decodeBasicEntities(text) {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (full, dec, hex, named) => {
    if (dec) {
      const code = Number.parseInt(dec, 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return map[String(named).toLowerCase()] ?? full;
  });
}

/**
 * Strips scripts, styles, SVGs, comments, and HTML tags to deterministic normalized plain text.
 */
export function normalizeDocumentText(html) {
  if (typeof html !== 'string') return '';
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeBasicEntities(stripped).replace(/\s+/g, ' ').trim();
}

/**
 * Computes deterministic SHA-256 hex digest and bounded excerpt for normalized document text.
 */
export function computeDocumentFingerprint(html, maxChars = 6000) {
  const normalized = normalizeDocumentText(html);
  const contentHash = createHash('sha256').update(normalized, 'utf8').digest('hex');
  const excerpt = normalized.slice(0, maxChars);
  return Object.freeze({
    contentHash,
    excerpt,
    textLength: normalized.length
  });
}

/**
 * Safely fetches an official vendor documentation page with SSRF validation, timeout, and size cap.
 */
export async function fetchVendorDocument({
  url,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Missing fetch implementation');
  }

  let currentUrl = assertAllowedVendorUrl(url);
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1'
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (err) {
      const errorCode = err && typeof err === 'object' && (err.name === 'AbortError' || err.name === 'TimeoutError')
        ? 'timeout'
        : 'network_error';
      return Object.freeze({
        ok: false,
        url,
        httpStatus: null,
        contentHash: null,
        excerpt: null,
        errorCode
      });
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers?.get?.('location');
      if (!location || hop === MAX_REDIRECT_HOPS) {
        return Object.freeze({
          ok: false,
          url,
          httpStatus: response.status,
          contentHash: null,
          excerpt: null,
          errorCode: 'redirect_blocked'
        });
      }
      try {
        const resolved = new URL(location, currentUrl).href;
        currentUrl = assertAllowedVendorUrl(resolved);
        continue;
      } catch {
        return Object.freeze({
          ok: false,
          url,
          httpStatus: response.status,
          contentHash: null,
          excerpt: null,
          errorCode: 'redirect_blocked'
        });
      }
    }

    if (!response.ok) {
      const httpStatus = Number.isInteger(response.status) ? response.status : null;
      const isBotBlocked = httpStatus === 401 || httpStatus === 403;
      return Object.freeze({
        ok: false,
        url,
        httpStatus,
        contentHash: null,
        excerpt: null,
        errorCode: isBotBlocked ? 'blocked_by_bot_protection' : `http_${response.status}`
      });
    }

    const rawHtml = await response.text();
    if (Buffer.byteLength(rawHtml, 'utf8') > maxBytes) {
      return Object.freeze({
        ok: false,
        url,
        httpStatus: response.status,
        contentHash: null,
        excerpt: null,
        errorCode: 'response_too_large'
      });
    }

    const fp = computeDocumentFingerprint(rawHtml);
    return Object.freeze({
      ok: true,
      url,
      httpStatus: response.status,
      contentHash: fp.contentHash,
      excerpt: fp.excerpt,
      errorCode: null
    });
  }

  return Object.freeze({
    ok: false,
    url,
    httpStatus: null,
    contentHash: null,
    excerpt: null,
    errorCode: 'redirect_blocked'
  });
}

function parseAiExtraction(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return Object.freeze({
      meaningfulChange: true,
      summary: 'Content hash changed; AI extraction returned empty output.',
      affectedRows: Object.freeze([]),
      recommendedAction: 'Review vendor documentation URL manually.'
    });
  }
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const parsed = JSON.parse(cleaned);
    return Object.freeze({
      meaningfulChange: Boolean(parsed.meaningfulChange),
      summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : 'Content changed.',
      affectedRows: Object.freeze(Array.isArray(parsed.affectedRows) ? parsed.affectedRows.map(String) : []),
      recommendedAction: typeof parsed.recommendedAction === 'string' && parsed.recommendedAction.trim()
        ? parsed.recommendedAction.trim()
        : 'Review updated documentation and refresh verified-vendor-facts.json if needed.'
    });
  } catch {
    return Object.freeze({
      meaningfulChange: true,
      summary: cleaned.slice(0, 300),
      affectedRows: Object.freeze([]),
      recommendedAction: 'Review updated documentation and refresh verified-vendor-facts.json if needed.'
    });
  }
}

/**
 * Executes the daily vendor documentation research monitor with fail-closed gates and AI drift analysis.
 */
export async function runResearchMonitor({
  verifiedFacts,
  fingerprints = { schemaVersion: 1, updatedAt: null, urls: {} },
  fetchImpl = globalThis.fetch,
  runAiPrompt = null,
  allowLiveMonitor = false,
  allowLiveAi = false,
  now = new Date().toISOString()
} = {}) {
  if (allowLiveMonitor !== true) {
    return Object.freeze({
      ok: false,
      reason: 'live_monitor_disabled',
      updatedAt: now,
      counts: Object.freeze({ total: 0, unchanged: 0, initialBaseline: 0, changed: 0, blockedByBotProtection: 0, fetchError: 0 }),
      results: Object.freeze([]),
      updatedFingerprints: fingerprints,
      estimatedCostMinor: 0
    });
  }

  const monitored = collectMonitoredVendorUrls(verifiedFacts);
  const existingUrls = fingerprints?.urls && typeof fingerprints.urls === 'object' ? fingerprints.urls : {};
  const nextUrls = {};
  const results = [];
  const counts = { total: monitored.length, unchanged: 0, initialBaseline: 0, changed: 0, blockedByBotProtection: 0, fetchError: 0 };

  for (const entry of monitored) {
    const prior = existingUrls[entry.url] ?? null;
    const fetched = await fetchVendorDocument({ url: entry.url, fetchImpl });

    if (!fetched.ok) {
      const isBotBlocked = fetched.httpStatus === 401 || fetched.httpStatus === 403;
      if (isBotBlocked) {
        counts.blockedByBotProtection++;
      } else {
        counts.fetchError++;
      }
      if (prior) {
        nextUrls[entry.url] = { ...prior };
      }
      results.push(Object.freeze({
        url: entry.url,
        status: isBotBlocked ? 'blocked_by_bot_protection' : 'fetch_error',
        httpStatus: fetched.httpStatus,
        errorCode: fetched.errorCode,
        manualReviewRequired: isBotBlocked,
        contentHash: prior?.contentHash ?? null,
        aiAnalysis: null,
        references: entry.references
      }));
      continue;
    }

    nextUrls[entry.url] = {
      contentHash: fetched.contentHash,
      lastCheckedAt: now
    };

    if (!prior || !prior.contentHash) {
      counts.initialBaseline++;
      results.push(Object.freeze({
        url: entry.url,
        status: 'initial_baseline',
        httpStatus: fetched.httpStatus,
        errorCode: null,
        contentHash: fetched.contentHash,
        aiAnalysis: null,
        references: entry.references
      }));
      continue;
    }

    if (prior.contentHash === fetched.contentHash) {
      counts.unchanged++;
      results.push(Object.freeze({
        url: entry.url,
        status: 'unchanged',
        httpStatus: fetched.httpStatus,
        errorCode: null,
        contentHash: fetched.contentHash,
        aiAnalysis: null,
        references: entry.references
      }));
      continue;
    }

    counts.changed++;
    let aiAnalysis = null;
    if (allowLiveAi === true && typeof runAiPrompt === 'function') {
      const prompt = [
        `Monitored URL: ${entry.url}`,
        'Existing verified-vendor-facts rows referencing this URL:',
        JSON.stringify(entry.references),
        'New normalized page excerpt:',
        fetched.excerpt,
        'Return strict JSON only: {"meaningfulChange": boolean, "summary": string, "affectedRows": string[], "recommendedAction": string}'
      ].join(' | ').replace(/[<>\x00-\x1f\x7f]+/g, ' ').trim();

      const aiResult = await runAiPrompt({
        taskClass: 'extraction',
        prompt,
        systemPrompt: 'You compare existing verified vendor documentation summaries against newly fetched page text. Return strict JSON only.',
        requestedTokens: 2048,
        maxOutputTokens: 400
      });

      aiAnalysis = aiResult?.ok
        ? parseAiExtraction(aiResult.text)
        : Object.freeze({
          meaningfulChange: true,
          summary: `Content hash changed; AI analysis unavailable (${aiResult?.reason ?? 'unknown'}).`,
          affectedRows: Object.freeze(entry.references.map(r => r.dimension)),
          recommendedAction: 'Review updated documentation manually.'
        });
    }

    results.push(Object.freeze({
      url: entry.url,
      status: 'changed',
      httpStatus: fetched.httpStatus,
      errorCode: null,
      contentHash: fetched.contentHash,
      aiAnalysis,
      references: entry.references
    }));
  }

  const sortedUrls = Object.fromEntries(
    Object.entries(nextUrls).sort(([a], [b]) => a.localeCompare(b, 'en'))
  );

  return Object.freeze({
    ok: true,
    reason: null,
    updatedAt: now,
    counts: Object.freeze(counts),
    results: Object.freeze(results),
    updatedFingerprints: Object.freeze({
      schemaVersion: 1,
      updatedAt: now,
      urls: sortedUrls
    }),
    estimatedCostMinor: 0
  });
}

/**
 * Returns an updated copy of verified-vendor-facts.json where ONLY entries
 * whose monitored sourceUrls were all fetched cleanly (HTTP 200 / status === 'unchanged')
 * have their checkedAt date updated to YYYY-MM-DD (UTC).
 *
 * Note: pair-level checkedAt is intentionally conservative (if one vendor's URL
 * fails, e.g. Cloudways pricing.php or Semrush kb/1409-user-management, the
 * pair's checkedAt stays pinned). Individual product pages and homepage badges
 * read per-vendor oldest timestamps via getProductCheckedAtFromFingerprints()
 * so a single failing URL never stalls the partner vendor's display date.
 */
export function refreshVerifiedFactsCheckedAt(verifiedFacts, monitorResult, dateIso) {
  if (!verifiedFacts || typeof verifiedFacts !== 'object' || Array.isArray(verifiedFacts)) {
    throw new Error('Invalid verifiedFacts input');
  }
  const dateStr = typeof dateIso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateIso)
    ? dateIso.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const unchangedUrls = new Set();
  for (const entry of monitorResult?.results ?? []) {
    if (entry && entry.status === 'unchanged' && entry.httpStatus === 200 && typeof entry.url === 'string') {
      unchangedUrls.add(entry.url);
    }
  }

  const next = {};
  for (const [slug, pair] of Object.entries(verifiedFacts)) {
    if (!pair || typeof pair !== 'object' || !Array.isArray(pair.rows)) {
      next[slug] = pair;
      continue;
    }
    const urls = pair.rows
      .flatMap((row) => [row?.first?.sourceUrl, row?.second?.sourceUrl])
      .filter((url) => typeof url === 'string' && url.length > 0);
    const allUnchanged = urls.length > 0 && urls.every((url) => unchangedUrls.has(url));
    next[slug] = {
      ...pair,
      checkedAt: allUnchanged ? dateStr : pair.checkedAt,
      rows: pair.rows.map((row) => ({
        ...row,
        first: row?.first ? { ...row.first } : row?.first,
        second: row?.second ? { ...row.second } : row?.second
      }))
    };
  }
  return next;
}

function rankVendorEmailLocal(localPart) {
  const normalized = localPart.toLowerCase();
  for (let i = 0; i < EMAIL_PRIORITY_PREFIXES.length; i++) {
    const prefix = EMAIL_PRIORITY_PREFIXES[i];
    if (normalized === prefix || normalized.startsWith(prefix + '+') || normalized.startsWith(prefix + '.')) {
      return i;
    }
  }
  return EMAIL_PRIORITY_PREFIXES.length;
}

/**
 * Extracts and ranks official-domain emails from HTML (mailto: links and plain text).
 * Filters out third-party domains, noreply/compliance/billing aliases, and asset strings.
 */
export function extractOfficialVendorEmails(html, officialDomain) {
  if (typeof html !== 'string' || !html || typeof officialDomain !== 'string') return [];
  const targetDomain = officialDomain.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!targetDomain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(targetDomain)) return [];

  const candidates = new Set();
  const collectCandidate = (rawEmail) => {
    if (typeof rawEmail !== 'string') return;
    const cleaned = decodeBasicEntities(rawEmail).trim().replace(/^[,;:(<]+|[,;:)>.\]]+$/g, '').toLowerCase();
    if (!cleaned || cleaned.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(cleaned)) return;
    if (ASSET_EXTENSION_PATTERN.test(cleaned)) return;
    const [localPart, host] = cleaned.split('@');
    if (!localPart || !host) return;
    if (host !== targetDomain && !host.endsWith('.' + targetDomain)) return;
    if (IGNORED_EMAIL_LOCALS.has(localPart)) return;
    if (/(?:noreply|no-reply|donotreply|mailer-daemon)/i.test(localPart)) return;
    if (/\b\d+x\b/i.test(localPart)) return;
    candidates.add(cleaned);
  };

  let match;
  MAILTO_SCAN_PATTERN.lastIndex = 0;
  while ((match = MAILTO_SCAN_PATTERN.exec(html)) !== null) {
    try {
      collectCandidate(decodeURIComponent(match[1]));
    } catch {
      collectCandidate(match[1]);
    }
  }

  const plainText = normalizeDocumentText(html);
  EMAIL_SCAN_PATTERN.lastIndex = 0;
  while ((match = EMAIL_SCAN_PATTERN.exec(plainText)) !== null) {
    collectCandidate(match[0]);
  }

  return [...candidates].sort((a, b) => {
    const rankDiff = rankVendorEmailLocal(a.split('@')[0]) - rankVendorEmailLocal(b.split('@')[0]);
    if (rankDiff !== 0) return rankDiff;
    return a.localeCompare(b, 'en');
  });
}

async function fetchRawVendorHtml({
  url,
  fetchImpl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES
}) {
  let currentUrl = assertAllowedVendorUrl(url);
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1'
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (err) {
      const errorCode = err && typeof err === 'object' && (err.name === 'AbortError' || err.name === 'TimeoutError')
        ? 'timeout'
        : 'network_error';
      return { ok: false, url, httpStatus: null, html: null, errorCode };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers?.get?.('location');
      if (!location || hop === MAX_REDIRECT_HOPS) {
        return { ok: false, url, httpStatus: response.status, html: null, errorCode: 'redirect_blocked' };
      }
      try {
        currentUrl = assertAllowedVendorUrl(new URL(location, currentUrl).href);
        continue;
      } catch {
        return { ok: false, url, httpStatus: response.status, html: null, errorCode: 'redirect_blocked' };
      }
    }

    if (!response.ok) {
      return {
        ok: false,
        url,
        httpStatus: Number.isInteger(response.status) ? response.status : null,
        html: null,
        errorCode: `http_${response.status}`
      };
    }

    const html = await response.text();
    if (Buffer.byteLength(html, 'utf8') > maxBytes) {
      return { ok: false, url, httpStatus: response.status, html: null, errorCode: 'response_too_large' };
    }

    return { ok: true, url: currentUrl, httpStatus: response.status, html, errorCode: null };
  }
  return { ok: false, url, httpStatus: null, html: null, errorCode: 'redirect_blocked' };
}

/**
 * Checks each unverified vendor's official programUrl and monitored verified-vendor-facts URLs
 * for a genuine official-domain contact email. Never fabricates emails and fails closed on errors.
 */
export async function discoverVendorContacts({
  candidates,
  products,
  verifiedVendorFacts,
  fetchImpl = globalThis.fetch,
  nowIso = new Date().toISOString(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES
} = {}) {
  if (!Array.isArray(candidates)) throw new Error('Affiliate candidates must be an array');
  if (typeof fetchImpl !== 'function') throw new Error('Missing fetch implementation');

  const allowedUrls = collectAllowedOfficialUrls(candidates, verifiedVendorFacts);
  const monitoredUrls = collectMonitoredVendorUrls(verifiedVendorFacts).map(entry => entry.url);
  const productIds = Array.isArray(products) ? new Set(products.map(p => p.id)) : null;

  const discovered = [];
  const skippedVerified = [];
  const notFound = [];
  const errors = [];

  for (const candidate of candidates) {
    const productId = candidate?.productId;
    if (typeof productId !== 'string' || !productId) continue;
    if (productIds && !productIds.has(productId)) continue;

    if (candidate.contactEmailVerified === true && typeof candidate.contactEmail === 'string' && candidate.contactEmail) {
      skippedVerified.push(productId);
      continue;
    }

    const officialDomain = VENDOR_DOMAIN_BY_ID[productId];
    if (!officialDomain) {
      notFound.push(productId);
      continue;
    }

    const candidateUrls = [];
    if (typeof candidate.programUrl === 'string' && allowedUrls.has(candidate.programUrl)) {
      candidateUrls.push(candidate.programUrl);
    }
    for (const url of monitoredUrls) {
      if (!allowedUrls.has(url) || candidateUrls.includes(url)) continue;
      try {
        const host = new URL(url).hostname.toLowerCase();
        if (host === officialDomain || host.endsWith('.' + officialDomain)) {
          candidateUrls.push(url);
        }
      } catch {
        // Ignore malformed URLs
      }
    }

    let foundForVendor = null;
    for (const sourceUrl of candidateUrls) {
      const fetched = await fetchRawVendorHtml({ url: sourceUrl, fetchImpl, timeoutMs, maxBytes });
      if (!fetched.ok) {
        errors.push(Object.freeze({
          productId,
          url: sourceUrl,
          httpStatus: fetched.httpStatus,
          errorCode: fetched.errorCode
        }));
        continue;
      }
      const emails = extractOfficialVendorEmails(fetched.html, officialDomain);
      if (emails.length > 0) {
        foundForVendor = Object.freeze({
          productId,
          contactEmail: emails[0],
          contactEmailSourceUrl: sourceUrl,
          contactEmailVerified: true
        });
        break;
      }
    }

    if (foundForVendor) {
      discovered.push(foundForVendor);
    } else {
      notFound.push(productId);
    }
  }

  return Object.freeze({
    ok: true,
    checkedAt: nowIso,
    discovered: Object.freeze(discovered),
    skippedVerified: Object.freeze(skippedVerified),
    notFound: Object.freeze(notFound),
    errors: Object.freeze(errors)
  });
}

/**
 * Formats a Markdown drift report for GitHub Step Summary and PR bodies.
 */
export function formatMonitorReportMarkdown(result, vendorContacts = null) {
  const lines = [
    '# Agent 1 — Daily Vendor Documentation & Pricing Monitor',
    '',
    `- **Checked at:** ${result.updatedAt ?? 'unknown'}`,
    `- **Monitored URLs:** ${result.counts?.total ?? 0}`,
    `- **Unchanged:** ${result.counts?.unchanged ?? 0}`,
    `- **Initial baselines:** ${result.counts?.initialBaseline ?? 0}`,
    `- **Changed:** ${result.counts?.changed ?? 0}`,
    `- **Blocked by bot protection (manual review):** ${result.counts?.blockedByBotProtection ?? 0}`,
    `- **Fetch warnings:** ${result.counts?.fetchError ?? 0}`,
    `- **estimatedCostMinor:** ${result.estimatedCostMinor ?? 0}`,
    ''
  ];

  const changed = (result.results ?? []).filter(r => r.status === 'changed');
  if (changed.length > 0) {
    lines.push('## Changed Documentation URLs', '');
    for (const item of changed) {
      lines.push(`### ${item.url}`);
      if (item.aiAnalysis) {
        lines.push(`- **Meaningful change:** ${item.aiAnalysis.meaningfulChange}`);
        lines.push(`- **Summary:** ${item.aiAnalysis.summary}`);
        lines.push(`- **Affected rows:** ${item.aiAnalysis.affectedRows.join(', ') || 'None specified'}`);
        lines.push(`- **Recommended action:** ${item.aiAnalysis.recommendedAction}`);
      } else {
        lines.push('- **Summary:** Content SHA-256 changed (AI analysis skipped).');
      }
      lines.push('');
    }
  }

  const botBlocked = (result.results ?? []).filter(r => r.status === 'blocked_by_bot_protection');
  if (botBlocked.length > 0) {
    lines.push('## Blocked by Bot Protection (Manual Verification Required)', '');
    for (const item of botBlocked) {
      lines.push(`- ${item.url} — \`${item.errorCode}\` (HTTP ${item.httpStatus ?? 'null'}; periodic manual check required)`);
    }
    lines.push('');
  }

  const errors = (result.results ?? []).filter(r => r.status === 'fetch_error');
  if (errors.length > 0) {
    lines.push('## Fetch Warnings', '');
    for (const err of errors) {
      lines.push(`- ${err.url} — \`${err.errorCode}\` (HTTP ${err.httpStatus ?? 'null'})`);
    }
    lines.push('');
  }

  if (vendorContacts && typeof vendorContacts === 'object') {
    const discoveredSlugs = (vendorContacts.discovered ?? []).map(d => d.productId);
    const skippedCount = (vendorContacts.skippedVerified ?? []).length;
    const notFoundSlugs = vendorContacts.notFound ?? [];
    const errorCount = (vendorContacts.errors ?? []).length;
    lines.push('## Discovered Vendor Contacts', '');
    lines.push(`- **Newly discovered:** ${discoveredSlugs.length}${discoveredSlugs.length > 0 ? ` (${discoveredSlugs.join(', ')})` : ''}`);
    lines.push(`- **Already verified (skipped):** ${skippedCount}`);
    lines.push(`- **No official email found:** ${notFoundSlugs.length}${notFoundSlugs.length > 0 ? ` (${notFoundSlugs.join(', ')})` : ''}`);
    lines.push(`- **Fetch errors:** ${errorCount}`);
    lines.push('');
  }

  return lines.join('\n');
}
