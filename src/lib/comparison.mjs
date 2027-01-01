/**
 * Read-only candidate comparison. No scraped data, fit inference, ranking,
 * commissions, advertising status or anonymous buyer tracking are involved.
 */
import { isVendorSourceUrl } from './vendor-source.mjs';
import { getProductCheckedAtFromFingerprints } from './verified-vendor-facts.mjs';
function assertUniqueProducts(products) {
  if (
    !Array.isArray(products) ||
    products.some(
      (p) =>
        !p ||
        typeof p.id !== 'string' ||
        typeof p.category !== 'string' ||
        p.category.trim().length === 0 ||
        typeof p.name !== 'string' ||
        p.name.trim().length === 0
    )
  ) {
    throw new Error('Invalid product catalog');
  }
  if (products.some(p => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.id))) {
    throw new Error('Invalid product id');
  }
  const ids = new Set(products.map(p => p.id));
  if (ids.size !== products.length) throw new Error('Duplicate product id');
}

export function comparisonCategories(products) {
  assertUniqueProducts(products);
  return [...new Set(products.map((product) => product.category))].sort((a, b) => a.localeCompare(b));
}

export function categoryCandidates(products, category) {
  if (!comparisonCategories(products).includes(category)) throw new Error('Unknown software category');
  return products.filter(p => p.category === category).sort((a, b) => a.name.localeCompare(b.name));
}

function info(product) {
  let checkedAt = null;
  try { checkedAt = getProductCheckedAtFromFingerprints(product.id); } catch { /* No validated snapshot exists for this product. */ }
  const priceLabel = typeof product.startingPriceUsdPerSeat === 'number' && Number.isFinite(product.startingPriceUsdPerSeat)
    ? `From $${product.startingPriceUsdPerSeat}${product.billingModel === 'flat-monthly' ? '/mo' : '/seat/mo'} (verify quote)`
    : (checkedAt ? 'Custom / verify with vendor' : 'Check official provider');
  return {
    id: product.id,
    name: product.name,
    category: product.category,
    description: product.description,
    editorialStatus: checkedAt ? `Vendor-Doc Checked (${checkedAt})` : 'No dated vendor-doc snapshot',
    identifiedSources: Array.isArray(product.sources)
      ? product.sources.filter(source => source && isVendorSourceUrl(product,source.url)).length
      : 0,
    teamFit: product.verified === true && product.supportedTeams?.length
      ? product.supportedTeams.join(', ')
      : 'Verify for your team size',
    budgetFit: product.verified === true && product.budgetTiers?.length
      ? product.budgetTiers.join(', ')
      : 'Verify for your budget',
    pricing: priceLabel,
    affiliateStatus: 'No affiliate links active',
    profileUrl: `/software/${product.id}/`
  };
}

/** Evidence-safe, alphabetical rows shared by no-JS and interactive comparisons. */
export function categoryComparisonRows(products, category) {
  return categoryCandidates(products, category).map(info);
}

export function compareCandidates(products, category, firstId, secondId) {
  const pool = categoryCandidates(products, category);
  if (firstId === secondId) throw new Error('Select two different products');
  const first = pool.find(p => p.id === firstId);
  const second = pool.find(p => p.id === secondId);
  if (!first || !second) throw new Error('Select two products from the same category');
  return {
    category,
    products: [info(first), info(second)],
    rows: [
      { label: 'Overview (unverified)', key: 'description' },
      { label: 'Editorial verification', key: 'editorialStatus' },
      { label: 'Vendor sources identified (not verified)', key: 'identifiedSources' },
      { label: 'Team suitability', key: 'teamFit' },
      { label: 'Budget suitability', key: 'budgetFit' },
      { label: 'Pricing', key: 'pricing' },
      { label: 'Affiliate status', key: 'affiliateStatus' }
    ]
  };
}
