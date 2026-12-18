/**
 * Normalizes raw product categories across legacy (products.json) and extended
 * (extended-catalog.json) into public display categories and monogram badges.
 */
export function normalizeDisplayCategory(rawCategory) {
  const key = String(rawCategory || '').trim().toLowerCase();
  if (key === 'crm' || key === 'sales') return 'CRM';
  if (key === 'seo') return 'SEO';
  if (key === 'hosting' || key === 'managed hosting') return 'Managed Hosting';
  return String(rawCategory || 'Other');
}

export function categoryBadgeClass(displayCategory) {
  if (displayCategory === 'CRM') return 'sw-cat-crm';
  if (displayCategory === 'SEO') return 'sw-cat-seo';
  return 'sw-cat-hosting';
}

export function toolMonogram(name) {
  const words = String(name || '')
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  const clean = (words[0] || 'SP').replace(/[^a-zA-Z0-9]/g, '');
  return clean.slice(0, 2).toUpperCase() || 'SP';
}

export function formatCatalogForDisplay(products, extendedProducts) {
  return [...products, ...extendedProducts].map((item) => {
    const displayCategory = normalizeDisplayCategory(item.category);
    return {
      id: item.id,
      name: item.name,
      category: displayCategory,
      badgeClass: categoryBadgeClass(displayCategory),
      monogram: toolMonogram(item.name),
      description: item.description,
      startingPriceUsdPerSeat: typeof item.startingPriceUsdPerSeat === 'number' ? item.startingPriceUsdPerSeat : 45,
      billingModel: item.billingModel === 'flat-monthly' ? 'flat-monthly' : 'per-seat',
    };
  });
}
