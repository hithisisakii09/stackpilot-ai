import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { 
  buildSoftwareApplicationSchema, 
  buildFAQSchema, 
  buildBreadcrumbSchema,
  buildWebApplicationSchema,
  buildArticleSchema,
  serializeJsonLd 
} from '../src/lib/structured-data.mjs';

const products = JSON.parse(readFileSync(new URL('../src/data/products.json', import.meta.url), 'utf8'));

test('buildSoftwareApplicationSchema produces valid Schema.org SoftwareApplication object', () => {
  const hubspot = products.find(p => p.id === 'hubspot');
  const schema = buildSoftwareApplicationSchema(hubspot);

  assert.equal(schema['@context'], 'https://schema.org');
  assert.equal(schema['@type'], 'SoftwareApplication');
  assert.equal(schema.name, 'HubSpot');
  assert.equal(schema.applicationCategory, 'CRM');
  assert.equal(schema.operatingSystem, 'Cloud-based');
  assert.ok(schema.description);
  for (const product of products) {
    const candidate = buildSoftwareApplicationSchema(product);
    for (const field of ['offers', 'price', 'availability', 'aggregateRating', 'review']) {
      assert.equal(Object.hasOwn(candidate, field), false, `${product.id}: ${field}`);
    }
  }
});

test('buildFAQSchema produces valid Schema.org FAQPage', () => {
  const faqs = [
    { question: 'Is HubSpot or Pipedrive better for small teams?', answer: 'Both offer distinct workflows depending on your focus.' },
    { question: 'Are these pricing figures final?', answer: 'No, all pricing requires verification directly with the vendor.' }
  ];
  const schema = buildFAQSchema(faqs);

  assert.equal(schema['@context'], 'https://schema.org');
  assert.equal(schema['@type'], 'FAQPage');
  assert.equal(schema.mainEntity.length, 2);
  assert.equal(schema.mainEntity[0]['@type'], 'Question');
  assert.equal(schema.mainEntity[0].name, faqs[0].question);
  assert.equal(schema.mainEntity[0].acceptedAnswer['@type'], 'Answer');
  assert.equal(schema.mainEntity[0].acceptedAnswer.text, faqs[0].answer);
});

test('buildBreadcrumbSchema produces valid Schema.org BreadcrumbList', () => {
  const crumbs = [
    { name: 'Home', url: '/' },
    { name: 'Compare', url: '/compare/' },
    { name: 'HubSpot vs Pipedrive', url: '/compare/hubspot-vs-pipedrive/' }
  ];
  const schema = buildBreadcrumbSchema(crumbs);

  assert.equal(schema['@context'], 'https://schema.org');
  assert.equal(schema['@type'], 'BreadcrumbList');
  assert.equal(schema.itemListElement.length, 3);
  assert.equal(schema.itemListElement[0].position, 1);
  assert.equal(schema.itemListElement[0].name, 'Home');
  assert.equal(schema.itemListElement[2].position, 3);
  assert.equal(schema.itemListElement[2].name, 'HubSpot vs Pipedrive');
});

test('serializeJsonLd safely escapes HTML characters to prevent XSS breakout', () => {
  const dangerous = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Test</script><script>alert(1)</script>',
    description: 'A & B < C > D'
  };
  const jsonString = serializeJsonLd(dangerous);
  assert.doesNotMatch(jsonString, /<script/i);
  assert.match(jsonString, /\\u003c/i);
  // Must still parse back to valid JSON
  const parsed = JSON.parse(jsonString);
  assert.equal(parsed.name, 'Test</script><script>alert(1)</script>');
});

test('buildWebApplicationSchema produces valid Schema.org WebApplication object', () => {
  const schema = buildWebApplicationSchema({
    name: 'Software cost calculator',
    description: 'Compare software subscription costs privately in your browser.',
    url: '/tools/software-cost-calculator/',
    category: 'FinanceApplication'
  });

  assert.equal(schema['@context'], 'https://schema.org');
  assert.equal(schema['@type'], 'WebApplication');
  assert.equal(schema.name, 'Software cost calculator');
  assert.equal(schema.description, 'Compare software subscription costs privately in your browser.');
  assert.equal(schema.url, 'https://stackpilotai.app/tools/software-cost-calculator/');
  assert.equal(schema.applicationCategory, 'FinanceApplication');
  assert.equal(schema.operatingSystem, 'Any');
});

test('buildArticleSchema produces valid Schema.org Article object with first-party publisher', () => {
  const schema = buildArticleSchema({
    headline: 'Guide to SaaS total cost of ownership',
    description: 'Practical SaaS total cost guide.',
    url: '/guides/saas-total-cost-of-ownership/',
    dateModified: '2026-12-19'
  });

  assert.equal(schema['@context'], 'https://schema.org');
  assert.equal(schema['@type'], 'Article');
  assert.equal(schema.headline, 'Guide to SaaS total cost of ownership');
  assert.equal(schema.url, 'https://stackpilotai.app/guides/saas-total-cost-of-ownership/');
  assert.equal(schema.mainEntityOfPage, 'https://stackpilotai.app/guides/saas-total-cost-of-ownership/');
  assert.equal(schema.dateModified, '2026-12-19');
  assert.equal(schema.publisher['@type'], 'Organization');
  assert.equal(schema.publisher.name, 'StackPilot AI');
  assert.equal(schema.publisher.url, 'https://stackpilotai.app/');

  const withoutDate = buildArticleSchema({
    headline: 'CRM migration checklist',
    description: 'Independent CRM migration planning checklist.',
    url: '/guides/crm-migration-checklist/'
  });
  assert.equal(Object.hasOwn(withoutDate, 'dateModified'), false);
});

test('rejects invalid inputs fail-closed', () => {
  assert.throws(() => buildSoftwareApplicationSchema(null), /invalid/i);
  assert.throws(() => buildFAQSchema('invalid'), /array/i);
  assert.throws(() => buildFAQSchema([]), /empty/i);
  assert.throws(() => buildBreadcrumbSchema([]), /empty/i);
  assert.throws(() => buildWebApplicationSchema({ name: '', description: 'desc', url: '/tools/x/' }), /name/i);
  assert.throws(() => buildWebApplicationSchema({ name: 'App', description: '', url: '/tools/x/' }), /description/i);
  assert.throws(() => buildWebApplicationSchema({ name: 'App', description: 'desc', url: '' }), /url/i);
  assert.throws(() => buildArticleSchema({ headline: '', description: 'desc', url: '/guides/x/' }), /headline/i);
  assert.throws(() => buildArticleSchema({ headline: 'Guide', description: '', url: '/guides/x/' }), /description/i);
  assert.throws(() => buildArticleSchema({ headline: 'Guide', description: 'desc', url: '' }), /url/i);
  assert.throws(() => serializeJsonLd(null), /invalid/i);
});
