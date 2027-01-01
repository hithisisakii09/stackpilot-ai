/**
 * Schema.org JSON-LD structured data generators.
 * Pure, deterministic functions that produce valid Schema.org vocabulary objects.
 * Sanitized against script breakouts to ensure XSS safety in HTML templates.
 */
import { SITE_ORIGIN, canonicalUrl } from './site-origin.mjs';

export function buildSoftwareApplicationSchema(product) {
  if (!product || typeof product !== 'object' || typeof product.name !== 'string') {
    throw new Error('Invalid product for SoftwareApplication schema');
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: product.name,
    applicationCategory: product.category || 'BusinessApplication',
    operatingSystem: 'Cloud-based',
    description: product.description || `${product.name} software candidate profile.`,
    url: canonicalUrl(`/software/${product.id}/`)
  };
}

export function buildFAQSchema(faqs) {
  if (!Array.isArray(faqs)) {
    throw new Error('Invalid faqs input: must be an array');
  }
  if (faqs.length === 0) {
    throw new Error('Invalid faqs input: cannot be empty');
  }
  for (const faq of faqs) {
    if (!faq || typeof faq.question !== 'string' || typeof faq.answer !== 'string') {
      throw new Error('Invalid FAQ item: question and answer must be strings');
    }
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(faq => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer
      }
    }))
  };
}

export function buildBreadcrumbSchema(crumbs) {
  if (!Array.isArray(crumbs)) {
    throw new Error('Invalid crumbs input: must be an array');
  }
  if (crumbs.length === 0) {
    throw new Error('Invalid crumbs input: cannot be empty');
  }
  for (const crumb of crumbs) {
    if (!crumb || typeof crumb.name !== 'string' || typeof crumb.url !== 'string') {
      throw new Error('Invalid crumb item: name and url must be strings');
    }
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: canonicalUrl(crumb.url)
    }))
  };
}

export const BRAND_DESCRIPTION = 'StackPilot AI — Independent B2B SaaS Pricing & TCO Research';

export function buildOrganizationSchema({ name = 'StackPilot AI', url = '/', description = BRAND_DESCRIPTION } = {}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name,
    url: canonicalUrl(url),
    description,
    email: 'hello@stackpilotai.app'
  };
}

export function buildWebSiteSchema({ name = 'StackPilot AI', url = '/', description = BRAND_DESCRIPTION, searchPath = '/software/?q={search_term_string}' } = {}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name,
    url: canonicalUrl(url),
    description,
    publisher: {
      '@type': 'Organization',
      name,
      url: canonicalUrl('/'),
      description
    },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${canonicalUrl('/software/')}?q={search_term_string}`
      },
      'query-input': 'required name=search_term_string'
    }
  };
}

export function buildItemListSchema({ name, url, items } = {}) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('Invalid ItemList schema: name must be a non-empty string');
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Invalid ItemList schema: items must be a non-empty array');
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    url: canonicalUrl(url || '/'),
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      url: canonicalUrl(item.url)
    }))
  };
}

export function buildWebApplicationSchema({ name, description, url, category = 'BusinessApplication' } = {}) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('Invalid WebApplication schema: name must be a non-empty string');
  }
  if (typeof description !== 'string' || !description.trim()) {
    throw new Error('Invalid WebApplication schema: description must be a non-empty string');
  }
  if (typeof url !== 'string' || !url.trim()) {
    throw new Error('Invalid WebApplication schema: url must be a non-empty string');
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name,
    description,
    url: canonicalUrl(url),
    applicationCategory: category,
    operatingSystem: 'Any'
  };
}

export function buildArticleSchema({ headline, description, url, dateModified } = {}) {
  if (typeof headline !== 'string' || !headline.trim()) {
    throw new Error('Invalid Article schema: headline must be a non-empty string');
  }
  if (typeof description !== 'string' || !description.trim()) {
    throw new Error('Invalid Article schema: description must be a non-empty string');
  }
  if (typeof url !== 'string' || !url.trim()) {
    throw new Error('Invalid Article schema: url must be a non-empty string');
  }
  const pageUrl = canonicalUrl(url);
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline,
    description,
    url: pageUrl,
    mainEntityOfPage: pageUrl,
    publisher: {
      '@type': 'Organization',
      name: 'StackPilot AI',
      url: `${SITE_ORIGIN}/`
    }
  };
  if (typeof dateModified === 'string' && dateModified.trim()) {
    schema.dateModified = dateModified.trim();
  }
  return schema;
}

export function serializeJsonLd(schema) {
  if (!schema || typeof schema !== 'object') {
    throw new Error('Invalid schema object for JSON-LD serialization');
  }
  // Standard JSON serialization with HTML character escaping to prevent <script> breakout
  const json = JSON.stringify(schema, null, 2);
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
