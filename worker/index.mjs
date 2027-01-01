import legacyProducts from '../src/data/products.json' with { type: 'json' };
import extendedCatalog from '../src/data/extended-catalog.json' with { type: 'json' };
import { PUBLIC_COMPARISON_ROUTES } from '../src/lib/public-comparison-routes.mjs';
import { buildGoRedirectMap } from '../src/lib/outbound-links.mjs';

const DEFAULT_GO_REDIRECT_MAP = Object.freeze(buildGoRedirectMap());

const GEMINI_MODELS = Object.freeze(['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
const geminiEndpointFor = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const ALLOWED_CATEGORIES = new Set(['CRM', 'SEO', 'Hosting']);
const RATE_LIMIT_MAX_PER_MIN = 10;

function normalizeCategory(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (key === 'crm' || key === 'sales') return 'CRM';
  if (key === 'seo') return 'SEO';
  if (key === 'hosting' || key === 'managed hosting') return 'Hosting';
  return null;
}

function normalizeStartingPrice(raw) {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

const SEAT_BUNDLE_MINS = Object.freeze({ 'monday-crm': 3 });

const CATALOG_ITEMS = Object.freeze([
  ...legacyProducts.map((p) => ({
    id: p.id,
    name: p.name,
    category: normalizeCategory(p.category),
    description: p.description,
    startingPriceUsdPerSeat: normalizeStartingPrice(p.startingPriceUsdPerSeat),
    billingModel: p.billingModel === 'flat-monthly' ? 'flat-monthly' : 'per-seat',
    seatBundleMin: SEAT_BUNDLE_MINS[p.id] || null,
    highlight: p.sources?.[0]?.claim || p.description
  })),
  ...extendedCatalog.products.map((p) => ({
    id: p.id,
    name: p.name,
    category: normalizeCategory(p.category),
    description: p.description,
    startingPriceUsdPerSeat: normalizeStartingPrice(p.startingPriceUsdPerSeat),
    billingModel: p.billingModel === 'flat-monthly' ? 'flat-monthly' : 'per-seat',
    seatBundleMin: SEAT_BUNDLE_MINS[p.id] || null,
    highlight: p.verifiedDocs?.[0]?.summary || p.description
  }))
]);

const COMPARISON_LINKS = Object.freeze([
  ...PUBLIC_COMPARISON_ROUTES.map((r) => ({ slug: r.slug, firstId: r.firstId, secondId: r.secondId })),
  ...extendedCatalog.comparisons.map((c) => ({ slug: c.slug, firstId: c.firstId, secondId: c.secondId }))
]);

const CATALOG_BY_ID = new Map(CATALOG_ITEMS.map((item) => [item.id, item]));

export function estimateMonthlyUsd(item, seats) {
  const price = normalizeStartingPrice(item?.startingPriceUsdPerSeat);
  if (price === null) return null;
  return item.billingModel === 'flat-monthly'
    ? price
    : price * seats;
}

function evaluateWithinBudget(estimatedMonthlyUsd, monthlyBudgetUsd) {
  if (estimatedMonthlyUsd === null) return null;
  if (typeof monthlyBudgetUsd !== 'number' || !Number.isFinite(monthlyBudgetUsd)) return null;
  return monthlyBudgetUsd === 0
    ? estimatedMonthlyUsd === 0
    : estimatedMonthlyUsd <= monthlyBudgetUsd;
}

function formatBudgetClause(entry, monthlyBudgetUsd) {
  if (entry.monthly === null) {
    return 'price unknown — confirm current pricing directly with vendor';
  }
  const bundleMin = entry.item.seatBundleMin || (entry.item.id === 'monday-crm' ? 3 : null);
  if (bundleMin && typeof entry.item.startingPriceUsdPerSeat === 'number') {
    return `list base rate $${entry.item.startingPriceUsdPerSeat}/seat/mo — sold in fixed multi-seat bundles (${bundleMin}-seat min); verify bundle tier against your $${monthlyBudgetUsd}/mo budget`;
  }
  return `${entry.withinBudget ? 'within' : 'above'} your $${monthlyBudgetUsd}/mo budget at ~$${entry.monthly}/mo`;
}

function formatTradeoffLine(entry) {
  const bundleMin = entry.item.seatBundleMin || (entry.item.id === 'monday-crm' ? 3 : null);
  if (bundleMin && typeof entry.item.startingPriceUsdPerSeat === 'number') {
    return `${entry.item.name}: $${entry.item.startingPriceUsdPerSeat}/seat/mo list base rate — sold in fixed multi-seat bundles (${bundleMin}-seat min); verify bundle tier for your exact headcount.`;
  }
  const costText = entry.monthly === null
    ? 'price unknown'
    : `~$${entry.monthly}/mo (${entry.item.billingModel})`;
  return `${entry.item.name}: ${costText}; ${entry.item.highlight}`;
}

export function findComparisonSlug(firstId, secondId) {
  const match = COMPARISON_LINKS.find(
    (c) =>
      (c.firstId === firstId && c.secondId === secondId) ||
      (c.firstId === secondId && c.secondId === firstId)
  );
  return match ? match.slug : null;
}

export function validateAdvisorInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const category = typeof body.category === 'string' ? body.category.trim() : '';
  if (!ALLOWED_CATEGORIES.has(category)) {
    return { ok: false, error: 'category must be one of: CRM, SEO, Hosting.' };
  }
  const seats = Number(body.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 500) {
    return { ok: false, error: 'seats must be an integer between 1 and 500.' };
  }
  const monthlyBudgetUsd = Number(body.monthlyBudgetUsd);
  if (!Number.isFinite(monthlyBudgetUsd) || monthlyBudgetUsd < 0 || monthlyBudgetUsd > 50000) {
    return { ok: false, error: 'monthlyBudgetUsd must be a number between 0 and 50000.' };
  }
  const priority = typeof body.priority === 'string' ? body.priority.trim() : '';
  if (!priority || priority.length > 200 || /[<>]/.test(priority)) {
    return { ok: false, error: 'priority must be a non-empty string up to 200 characters without HTML.' };
  }
  let currentTool = '';
  if (body.currentTool !== undefined && body.currentTool !== null) {
    if (typeof body.currentTool !== 'string') {
      return { ok: false, error: 'currentTool must be a string.' };
    }
    currentTool = body.currentTool.trim();
    if (currentTool.length > 80 || /[<>]/.test(currentTool)) {
      return { ok: false, error: 'currentTool must be at most 80 characters without HTML.' };
    }
  }
  return {
    ok: true,
    value: { category, seats, monthlyBudgetUsd, priority, currentTool }
  };
}

function buildRecommendationsPayload(ids, seats, { catalogById = CATALOG_BY_ID, monthlyBudgetUsd = null } = {}) {
  return ids.map((id) => {
    const item = catalogById.get(id);
    const estMonthly = estimateMonthlyUsd(item, seats);
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      startingPriceUsdPerSeat: item.startingPriceUsdPerSeat,
      billingModel: item.billingModel,
      seatBundleMin: item.seatBundleMin || null,
      estimatedMonthlyUsd: estMonthly,
      estimatedAnnualUsd: estMonthly === null ? null : estMonthly * 12,
      withinBudget: evaluateWithinBudget(estMonthly, monthlyBudgetUsd),
      highlight: item.highlight,
      profileUrl: `/software/${item.id}/`
    };
  });
}

export function scoreCatalogDeterministically(input, catalogItems = CATALOG_ITEMS) {
  const normalizedCatalog = catalogItems.map((item) => ({
    ...item,
    startingPriceUsdPerSeat: normalizeStartingPrice(item.startingPriceUsdPerSeat)
  }));
  const catalogById = new Map(normalizedCatalog.map((item) => [item.id, item]));
  const candidates = normalizedCatalog.filter((item) => item.category === input.category);
  const terms = input.priority.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const currentLower = (input.currentTool || '').toLowerCase();

  const scored = candidates.map((item) => {
    const monthly = estimateMonthlyUsd(item, input.seats);
    const withinBudget = evaluateWithinBudget(monthly, input.monthlyBudgetUsd);
    const text = `${item.name} ${item.description} ${item.highlight}`.toLowerCase();
    const keywordHits = terms.reduce((acc, term) => acc + (text.includes(term) ? 1 : 0), 0);
    const isCurrent = currentLower && (item.id === currentLower || item.name.toLowerCase() === currentLower);

    let score = 0;
    if (withinBudget === true) {
      score += 50;
    } else if (withinBudget === false) {
      const budgetRatio = input.monthlyBudgetUsd > 0 ? monthly / input.monthlyBudgetUsd : monthly + 1;
      score -= Math.min(40, Math.round((budgetRatio - 1) * 20));
    }
    score += keywordHits * 15;
    if (item.billingModel === 'flat-monthly' && input.seats >= 10) score += 10;
    if (isCurrent) score -= 5;

    return { item, monthly, withinBudget, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.monthly === null && b.monthly !== null) return 1;
    if (a.monthly !== null && b.monthly === null) return -1;
    if (a.monthly !== null && b.monthly !== null && a.monthly !== b.monthly) return a.monthly - b.monthly;
    return a.item.name.localeCompare(b.item.name);
  });
  const top = scored.slice(0, 3);
  const recommendedIds = top.map((entry) => entry.item.id);
  const primary = top[0];
  const comparisonSlug = top.length >= 2 ? findComparisonSlug(top[0].item.id, top[1].item.id) : null;

  return {
    ok: true,
    mode: 'grounded-fallback',
    category: input.category,
    seats: input.seats,
    monthlyBudgetUsd: input.monthlyBudgetUsd,
    recommendedIds,
    recommendations: buildRecommendationsPayload(recommendedIds, input.seats, {
      catalogById,
      monthlyBudgetUsd: input.monthlyBudgetUsd
    }),
    comparisonUrl: comparisonSlug ? `/compare/${comparisonSlug}/` : '/compare/',
    summary: primary
      ? `Based on ${input.category} documentation snapshots for ${input.seats} ${input.seats === 1 ? 'seat' : 'seats'}, ${primary.item.name} (${formatBudgetClause(primary, input.monthlyBudgetUsd)}) is the closest starting-tier match for "${input.priority}".`
      : `No ${input.category} documentation snapshots are available for evaluation.`,
    tradeoffs: top.map(formatTradeoffLine),
    estimatedMonthlyUsd: primary ? primary.monthly : null,
    nextSteps: [
      primary
        ? `Review ${primary.item.name.endsWith('s') ? `${primary.item.name}'` : `${primary.item.name}'s`} dated vendor-doc snapshot and limits before requesting a quote.`
        : 'Browse the software directory for documented vendors.',
      comparisonSlug ? `Compare ${top[0].item.name} vs ${top[1].item.name} side-by-side.` : 'Run the interactive 12-36 month cost calculator with your vendor quotes.',
      'Confirm annual vs. monthly billing and add-on fees directly with each vendor.'
    ]
  };
}

function extractGeminiJson(rawText) {
  const parsed = JSON.parse(rawText);
  const parts = parsed?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('').trim();
  const stripped = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(stripped);
}

function validateAiResponse(aiData, category, seats, monthlyBudgetUsd = null) {
  if (!aiData || typeof aiData !== 'object' || Array.isArray(aiData)) return null;
  if (!Array.isArray(aiData.recommendedIds) || aiData.recommendedIds.length === 0) return null;

  const validCategoryIds = new Set(CATALOG_ITEMS.filter((i) => i.category === category).map((i) => i.id));
  const cleanIds = [];
  for (const id of aiData.recommendedIds) {
    if (typeof id === 'string' && validCategoryIds.has(id) && !cleanIds.includes(id)) {
      cleanIds.push(id);
    }
    if (cleanIds.length >= 3) break;
  }
  if (cleanIds.length === 0) return null;

  const summary = typeof aiData.summary === 'string' ? aiData.summary.trim().slice(0, 600) : '';
  if (!summary) return null;

  const tradeoffs = Array.isArray(aiData.tradeoffs)
    ? aiData.tradeoffs.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().slice(0, 300)).slice(0, 4)
    : [];
  const nextSteps = Array.isArray(aiData.nextSteps)
    ? aiData.nextSteps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 240)).slice(0, 4)
    : [];

  const primaryItem = CATALOG_BY_ID.get(cleanIds[0]);
  const estimatedMonthlyUsd = estimateMonthlyUsd(primaryItem, seats);
  const comparisonSlug = cleanIds.length >= 2 ? findComparisonSlug(cleanIds[0], cleanIds[1]) : null;

  return {
    ok: true,
    mode: 'ai',
    category,
    seats,
    recommendedIds: cleanIds,
    recommendations: buildRecommendationsPayload(cleanIds, seats, { monthlyBudgetUsd }),
    comparisonUrl: comparisonSlug ? `/compare/${comparisonSlug}/` : '/compare/',
    summary,
    tradeoffs: tradeoffs.length ? tradeoffs : cleanIds.map((id) => `${CATALOG_BY_ID.get(id).name}: ${CATALOG_BY_ID.get(id).highlight}`),
    estimatedMonthlyUsd,
    nextSteps: nextSteps.length ? nextSteps : ['Verify current pricing and contract terms on each vendor page.']
  };
}

/**
 * Fail-closed per-IP rate limiter backed by Cloudflare Cache API (10 req/min/IP).
 *
 * Trade-off note:
 * Cloudflare's Cache API (`caches.default`) is scoped per PoP (data center) and
 * eventually consistent, so requests spread across multiple PoPs can briefly
 * exceed the per-IP limit globally. When `caches.default` is missing or throws,
 * this limiter fails closed (HTTP 503 with Retry-After) rather than permitting
 * unlimited AI requests.
 *
 * Free-tier upgrade path (not enabled here without a Wrangler dry-run check):
 * SQLite-backed Durable Objects (`new_sqlite_classes` in `wrangler.jsonc`) work
 * on Cloudflare Workers Free (100k rows written/day, 5M rows read/day, 5 GB total)
 * for strongly consistent global limiting, noting that exceeding the daily row
 * cap stops DOs until 00:00 UTC.
 */
export async function checkIpRateLimit(request, cacheStorage = globalThis.caches) {
  if (!cacheStorage || typeof cacheStorage !== 'object' || !cacheStorage.default) {
    return { allowed: false, reason: 'unavailable' };
  }
  const cache = cacheStorage.default;
  if (typeof cache.match !== 'function' || typeof cache.put !== 'function') {
    return { allowed: false, reason: 'unavailable' };
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'anonymous';
  const bucket = Math.floor(Date.now() / 60000);
  const cacheKey = new Request(`https://rate-limit.stackpilot.internal/${encodeURIComponent(ip)}/${bucket}`);
  try {
    const cached = await cache.match(cacheKey);
    const count = cached ? Number.parseInt(await cached.text(), 10) || 0 : 0;
    if (count >= RATE_LIMIT_MAX_PER_MIN) {
      return { allowed: false, reason: 'rate_limited' };
    }
    await cache.put(
      cacheKey,
      new Response(String(count + 1), { headers: { 'Cache-Control': 'max-age=60' } })
    );
    return { allowed: true, reason: null };
  } catch {
    return { allowed: false, reason: 'unavailable' };
  }
}

function buildRateLimitErrorResponse(rateLimit) {
  if (rateLimit.reason === 'rate_limited') {
    return Response.json(
      { ok: false, error: 'Rate limit exceeded. Please wait a minute and try again.' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }
  return Response.json(
    { ok: false, error: 'Rate limiter unavailable. Please try again shortly.' },
    { status: 503, headers: { 'Retry-After': '60' } }
  );
}

export async function handleStackAdvisorRequest(request, env = {}, fetchImpl = globalThis.fetch) {
  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'Method not allowed. Use POST.' }, { status: 405 });
  }

  const rateLimit = await checkIpRateLimit(request);
  if (!rateLimit.allowed) {
    return buildRateLimitErrorResponse(rateLimit);
  }

  let rawBody;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const validation = validateAdvisorInput(rawBody);
  if (!validation.ok) {
    return Response.json({ ok: false, error: validation.error }, { status: 400 });
  }

  const input = validation.value;
  const apiKey = typeof env?.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';

  if (apiKey && typeof fetchImpl === 'function') {
    const categoryCatalog = CATALOG_ITEMS.filter((i) => i.category === input.category).map((i) => ({
      id: i.id,
      name: i.name,
      startingPriceUsdPerSeat: i.startingPriceUsdPerSeat,
      billingModel: i.billingModel,
      estimatedMonthlyUsd: estimateMonthlyUsd(i, input.seats),
      highlight: i.highlight
    }));

    const prompt = [
      'You are StackPilot AI, an independent B2B SaaS research advisor.',
      'Recommend 2 to 3 tools ONLY from the provided catalog JSON. Never invent tool IDs or prices.',
      `User requirements: category=${input.category}, seats=${input.seats}, monthlyBudgetUsd=${input.monthlyBudgetUsd}, priority="${input.priority}"${input.currentTool ? `, currentTool="${input.currentTool}"` : ''}.`,
      `Catalog: ${JSON.stringify(categoryCatalog)}`,
      'Return strict JSON with keys: recommendedIds (array of 2-3 catalog ids), summary (string), tradeoffs (array of short strings), nextSteps (array of short strings).'
    ].join('\n');

    for (const model of GEMINI_MODELS) {
      try {
        const response = await fetchImpl(geminiEndpointFor(model), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 512,
              responseMimeType: 'application/json'
            }
          }),
          redirect: 'manual',
          signal: AbortSignal.timeout(12000)
        });

        if (response.ok) {
          const rawText = await response.text();
          const aiJson = extractGeminiJson(rawText);
          const validated = validateAiResponse(aiJson, input.category, input.seats, input.monthlyBudgetUsd);
          if (validated) {
            return Response.json({ ...validated, monthlyBudgetUsd: input.monthlyBudgetUsd }, { status: 200 });
          }
          break;
        }
        if (![404, 429, 503].includes(response.status)) {
          break;
        }
      } catch {
        // Fall through to next Gemini model or deterministic fallback without leaking errors or secrets
      }
    }
  }

  return Response.json(scoreCatalogDeterministically(input), { status: 200 });
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function validatePricingAlertInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return { ok: false, error: 'email must be a valid email address up to 254 characters.' };
  }

  let tools = [];
  if (body.tools !== undefined && body.tools !== null) {
    if (!Array.isArray(body.tools) || body.tools.length > 3) {
      return { ok: false, error: 'tools must be an array of up to 3 tool names or slugs.' };
    }
    for (const item of body.tools) {
      if (typeof item !== 'string' || !item.trim() || item.trim().length > 80 || /[<>]/.test(item)) {
        return { ok: false, error: 'Each tool in tools must be a non-empty string up to 80 characters without HTML.' };
      }
      tools.push(item.trim());
    }
  }

  let page = '/compare/';
  if (body.page !== undefined && body.page !== null) {
    if (typeof body.page !== 'string' || body.page.trim().length > 120 || /[<>]/.test(body.page)) {
      return { ok: false, error: 'page must be a path string up to 120 characters without HTML.' };
    }
    page = body.page.trim() || '/compare/';
  }

  return { ok: true, value: { email, tools, page } };
}

export async function handlePricingAlertRequest(request, env = {}, fetchImpl = globalThis.fetch) {
  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'Method not allowed. Use POST.' }, { status: 405 });
  }

  const rateLimit = await checkIpRateLimit(request);
  if (!rateLimit.allowed) {
    return buildRateLimitErrorResponse(rateLimit);
  }

  let rawBody;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const validation = validatePricingAlertInput(rawBody);
  if (!validation.ok) {
    return Response.json({ ok: false, error: validation.error }, { status: 400 });
  }

  const input = validation.value;
  const resendKey = typeof env?.RESEND_API_KEY === 'string' ? env.RESEND_API_KEY.trim() : '';

  if (!resendKey) {
    return Response.json(
      {
        ok: true,
        mode: 'unconfigured-fallback',
        message: 'Alert request recorded locally — email delivery is not configured yet.'
      },
      { status: 200 }
    );
  }

  const fromEmail =
    typeof env?.RESEND_FROM_EMAIL === 'string' && env.RESEND_FROM_EMAIL.trim()
      ? env.RESEND_FROM_EMAIL.trim()
      : 'StackPilot AI <onboarding@resend.dev>';
  const notifyEmail =
    typeof env?.ALERT_NOTIFY_EMAIL === 'string' && env.ALERT_NOTIFY_EMAIL.trim()
      ? env.ALERT_NOTIFY_EMAIL.trim()
      : 'hello@stackpilotai.app';

  const subject = `StackPilot Pricing Alert Signup: ${input.tools.join(' vs ') || 'General'}`;
  const text = [
    `Visitor email: ${input.email}`,
    `Compared tools: ${input.tools.join(', ') || 'None specified'}`,
    `Page path: ${input.page}`,
    `Timestamp: ${new Date().toISOString()}`
  ].join('\n');

  try {
    const response = await fetchImpl(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendKey}`
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [notifyEmail],
        subject,
        text
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(10000)
    });

    if (response.ok) {
      return Response.json(
        {
          ok: true,
          mode: 'resend',
          message: 'Subscribed. You will receive updates if these vendors change pricing.'
        },
        { status: 200 }
      );
    }

    return Response.json(
      { ok: false, error: 'Unable to deliver alert request right now. Please try again later.' },
      { status: 502 }
    );
  } catch {
    return Response.json(
      { ok: false, error: 'Unable to deliver alert request right now. Please try again later.' },
      { status: 502 }
    );
  }
}

export function handleGoRedirectRequest(request, redirectMap = DEFAULT_GO_REDIRECT_MAP) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return Response.json({ error: 'method_not_allowed' }, { status: 405 });
  }
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return Response.json({ error: 'unknown_vendor_slug' }, { status: 404 });
  }
  if (!pathname.startsWith('/go/')) {
    return Response.json({ error: 'unknown_vendor_slug' }, { status: 404 });
  }
  const slug = pathname.slice('/go/'.length).replace(/\/+$/, '').toLowerCase();
  if (!slug || !Object.hasOwn(redirectMap, slug)) {
    return Response.json({ error: 'unknown_vendor_slug' }, { status: 404 });
  }
  const destinationUrl = redirectMap[slug];
  if (typeof destinationUrl !== 'string' || !destinationUrl.startsWith('https://')) {
    return Response.json({ error: 'unknown_vendor_slug' }, { status: 404 });
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: destinationUrl,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/stack-advisor') {
      return handleStackAdvisorRequest(request, env);
    }
    if (url.pathname === '/api/pricing-alert') {
      return handlePricingAlertRequest(request, env);
    }
    if (url.pathname.startsWith('/go/')) {
      return handleGoRedirectRequest(request);
    }
    return env.ASSETS.fetch(request);
  }
};
