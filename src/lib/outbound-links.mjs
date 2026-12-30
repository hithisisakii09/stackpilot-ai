/**
 * Shared outbound vendor link and affiliate redirect helper.
 *
 * SINGLE SOURCE OF TRUTH: src/data/affiliate-programs.json governs active
 * affiliate links (NOT src/data/products.json, where legacy `affiliateUrl: null`
 * and `verified: false` remain locked until separate editorial sign-off).
 *
 * A vendor's affiliate link is treated as active ONLY when:
 *   acceptedByProgram === true &&
 *   acceptedTerms === true &&
 *   typeof trackingUrl === 'string' &&
 *   trackingUrl.startsWith('https://')
 *
 * Otherwise, /go/<slug> falls back to the vendor's canonical https:// website
 * from products.json or extended-catalog.json. Zero open-redirect risk.
 */
import defaultProducts from '../data/products.json' with { type: 'json' };
import defaultExtendedCatalog from '../data/extended-catalog.json' with { type: 'json' };
import defaultAffiliatePrograms from '../data/affiliate-programs.json' with { type: 'json' };

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isSafeHttpsUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('https://')) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function isActiveAffiliateProgram(program) {
  return Boolean(
    program &&
    typeof program === 'object' &&
    program.acceptedByProgram === true &&
    program.acceptedTerms === true &&
    isSafeHttpsUrl(program.trackingUrl)
  );
}

export function hasActiveAffiliates(programs = defaultAffiliatePrograms) {
  if (!Array.isArray(programs)) return false;
  return programs.some(isActiveAffiliateProgram);
}

export function getActiveAffiliateSlugs(programs = defaultAffiliatePrograms) {
  if (!Array.isArray(programs)) return [];
  return programs
    .filter(isActiveAffiliateProgram)
    .map((p) => String(p.productId || '').trim().toLowerCase())
    .filter((slug) => SLUG_PATTERN.test(slug))
    .sort();
}

export function buildGoRedirectMap({
  products = defaultProducts,
  extendedCatalog = defaultExtendedCatalog,
  programs = defaultAffiliatePrograms
} = {}) {
  const activeTrackingBySlug = new Map();
  if (Array.isArray(programs)) {
    for (const program of programs) {
      if (isActiveAffiliateProgram(program) && typeof program.productId === 'string') {
        const slug = program.productId.trim().toLowerCase();
        if (SLUG_PATTERN.test(slug)) {
          activeTrackingBySlug.set(slug, program.trackingUrl);
        }
      }
    }
  }

  const allProducts = [
    ...(Array.isArray(products) ? products : []),
    ...(Array.isArray(extendedCatalog?.products) ? extendedCatalog.products : [])
  ];

  const redirectMap = Object.create(null);
  for (const product of allProducts) {
    if (!product || typeof product !== 'object' || typeof product.id !== 'string') continue;
    const slug = product.id.trim().toLowerCase();
    if (!SLUG_PATTERN.test(slug)) continue;
    const trackingUrl = activeTrackingBySlug.get(slug);
    const destinationUrl = trackingUrl || product.website;
    if (isSafeHttpsUrl(destinationUrl)) {
      redirectMap[slug] = destinationUrl;
    }
  }

  return { ...redirectMap };
}

export function getOutboundLink(slug, {
  products = defaultProducts,
  extendedCatalog = defaultExtendedCatalog,
  programs = defaultAffiliatePrograms
} = {}) {
  if (typeof slug !== 'string') return null;
  const normalizedSlug = slug.trim().toLowerCase();
  if (!SLUG_PATTERN.test(normalizedSlug)) return null;

  const redirectMap = buildGoRedirectMap({ products, extendedCatalog, programs });
  if (!Object.hasOwn(redirectMap, normalizedSlug)) return null;

  const activeProgram = Array.isArray(programs)
    ? programs.find((p) =>
        p &&
        typeof p.productId === 'string' &&
        p.productId.trim().toLowerCase() === normalizedSlug &&
        isActiveAffiliateProgram(p)
      )
    : null;
  const isAffiliate = Boolean(activeProgram);

  return {
    href: `/go/${normalizedSlug}`,
    destinationUrl: redirectMap[normalizedSlug],
    isAffiliate,
    rel: isAffiliate ? 'sponsored noopener noreferrer' : 'noopener noreferrer'
  };
}
