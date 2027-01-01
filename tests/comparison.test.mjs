import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonCategories, categoryCandidates, compareCandidates } from '../src/lib/comparison.mjs';
import products from '../src/data/products.json' with { type: 'json' };

test('candidate categories are stable and alphabetical', () => {
  assert.deepEqual(comparisonCategories(products), ['CRM', 'Hosting', 'SEO']);
});
test('candidate selections always stay in the same category', () => {
  assert.deepEqual(categoryCandidates(products, 'CRM').map(p => p.id), ['hubspot', 'pipedrive']);
  assert.throws(() => categoryCandidates(products, 'Gambling'), /Unknown/);
});
test('comparison is transparent about missing evidence', () => {
  const result = compareCandidates(products, 'CRM', 'hubspot', 'pipedrive');
  assert.equal(result.category, 'CRM');
  assert.deepEqual(result.products.map(p => p.name), ['HubSpot', 'Pipedrive']);
  assert.ok(result.products.every(p => p.teamFit.startsWith('Verify for your')));
  assert.ok(result.products.every(p => p.budgetFit.startsWith('Verify for your')));
  assert.ok(result.products.every(p => /^From \$\d+|^Custom \/ verify/.test(p.pricing)));
  assert.ok(result.products.every(p => /^Vendor-Doc Checked \(\d{4}-\d{2}-\d{2}\)$/.test(p.editorialStatus)));
});
test('comparison source counts never imply editorial verification', () => {
  const result = compareCandidates(products, 'SEO', 'ahrefs', 'semrush');
  assert.ok(result.products.every(p => p.identifiedSources >= 1));
  assert.equal(result.rows.find(r => r.key === 'identifiedSources').label,
    'Vendor sources identified (not verified)');
});
test('comparison keeps affiliate status out of suitability', () => {
  const result = compareCandidates(products, 'Hosting', 'cloudways', 'kinsta');
  assert.ok(result.products.every(p => p.affiliateStatus === 'No affiliate links active'));
  assert.ok(result.rows.every(r => !['affiliateUrl', 'score', 'commission'].includes(r.key)));
});
test('duplicate selections are invalid', () => {
  assert.throws(() => compareCandidates(products, 'CRM', 'hubspot', 'hubspot'), /different/);
});
test('cross-category selections are invalid', () => {
  assert.throws(() => compareCandidates(products, 'CRM', 'hubspot', 'ahrefs'), /same category/);
});
test('fabricated ids cannot be compared', () => {
  assert.throws(() => compareCandidates(products, 'CRM', 'fake', 'pipedrive'), /same category/);
});
test('unverified compatibility cannot leak from unapproved data', () => {
  const fake = [{ ...products[0], supportedTeams: ['Solo'], budgetTiers: ['Premium'], verified: false }, products[3]];
  const result = compareCandidates(fake, 'CRM', 'hubspot', 'pipedrive');
  assert.match(result.products[0].teamFit, /^Verify for your/);
  assert.match(result.products[0].budgetFit, /^Verify for your/);
});
test('comparison does not alter original catalog', () => {
  const copy = structuredClone(products);
  compareCandidates(products, 'CRM', 'hubspot', 'pipedrive');
  assert.deepEqual(products, copy);
});

test('ambiguous duplicate catalog IDs are rejected before comparison', () => {
  const ambiguous=[products[0],{...products[0],name:'Impersonated Vendor'},...products.slice(1)];
  assert.throws(() => compareCandidates(ambiguous,'CRM','hubspot','pipedrive'),/Duplicate product id/);
  assert.throws(() => categoryCandidates(ambiguous,'CRM'),/Duplicate product id/);
});

test('rejects unsafe product IDs before constructing research profile links', () => {
  for (const id of ['../admin', 'hubspot?ref=affiliate', 'hubspot/other', '', 'HUBSPOT']) {
    const unsafe=[{...products[0],id},...products.slice(1)];
    assert.throws(() => comparisonCategories(unsafe), /Invalid product id/);
    assert.throws(() => categoryCandidates(unsafe,'CRM'), /Invalid product id/);
  }
});

test('vendor documentation dates are labeled separately from product suitability', () => {
  const result = compareCandidates(products, 'CRM', 'hubspot', 'pipedrive');
  for (const entry of result.products) {
    assert.doesNotMatch(entry.description, /^Unverified catalog overview: /);
    assert.match(entry.editorialStatus, /^Vendor-Doc Checked \(\d{4}-\d{2}-\d{2}\)$/);
  }
});

test('non-boolean claimed verification cannot be shown as reviewed', () => {
  const fake=[{...products[0],verified:'true'},products[3]];
  const model=compareCandidates(fake,'CRM','hubspot','pipedrive');
  assert.match(model.products[0].editorialStatus, /^Vendor-Doc Checked \(\d{4}-\d{2}-\d{2}\)$/);
  assert.doesNotMatch(model.products[0].description,/^Unverified catalog overview:/);
});
test('unreviewed source counts cannot include malformed source objects', () => {
  const fake=[{...products[0],sources:[{},null,{url:'https://example.com'}]},products[3]];
  const model=compareCandidates(fake,'CRM','hubspot','pipedrive');
  assert.equal(model.products[0].identifiedSources,0);
});

test('six legitimate primary-source catalog records remain countable', () => {
  for (const category of ['CRM','SEO','Hosting']) {
    const entries=categoryCandidates(products,category);
    const model=compareCandidates(products,category,entries[0].id,entries[1].id);
    assert.deepEqual(model.products.map(item=>item.identifiedSources),[1,1],
      'Expected one first-party candidate source per vendor in '+category);
    assert.ok(model.products.every(item=>item.editorialStatus.startsWith('Vendor-Doc Checked (')));
  }
});
test('third-party and tracking sources never inflate evidence counts', () => {
  const fake=[{...products[0],sources:[
    {url:'https://knowledge.hubspot.com/import-and-export/export-records'},
    {url:'https://knowledge.hubspot.com.evil.example/claim'},
    {url:'https://www.hubspot.com/?utm_source=test'},
    {url:'https://other.example/claim'}
  ]},products[3]];
  const model=compareCandidates(fake,'CRM','hubspot','pipedrive');
  assert.equal(model.products[0].identifiedSources,1);
  assert.match(model.products[0].editorialStatus, /^Vendor-Doc Checked \(\d{4}-\d{2}-\d{2}\)$/);
});

test('root pages and nonstandard ports do not inflate identified documentation sources', () => {
  const fake=[{...products[0],sources:[
    {url:'https://knowledge.hubspot.com/'},
    {url:'https://knowledge.hubspot.com:8443/import-and-export/export-records'},
    {url:'https://knowledge.hubspot.com/import-and-export/export-records'}
  ]},products[3]];
  const model=compareCandidates(fake,'CRM','hubspot','pipedrive');
  assert.equal(model.products[0].identifiedSources,1);
  assert.match(model.products[0].editorialStatus, /^Vendor-Doc Checked \(\d{4}-\d{2}-\d{2}\)$/);
});


test('static category rows use the same evidence-safe model as interactive comparison', async () => {
  const comparison=await import('../src/lib/comparison.mjs');
  assert.equal(typeof comparison.categoryComparisonRows, 'function', 'Shared static-row projection must exist');
  for (const category of ['CRM','Hosting','SEO']) {
    const rows=comparison.categoryComparisonRows(products,category);
    const selected=compareCandidates(products,category,rows[0].id,rows[1].id);
    assert.deepEqual(rows,selected.products,'Static and interactive evidence projections must agree');
    assert.ok(rows.every(r=>r.teamFit.startsWith('Verify for your') && r.budgetFit.startsWith('Verify for your')));
    assert.ok(rows.every(r=>/^From \$\d+|^Custom \/ verify/.test(r.pricing)));
    assert.ok(rows.every(r=>r.editorialStatus.startsWith('Vendor-Doc Checked (')));
    assert.ok(rows.every(r=>!r.description.startsWith('Unverified catalog overview:')));
  }
});

test('static category rows do not trust string verification or alleged team suitability', async () => {
  const comparison=await import('../src/lib/comparison.mjs');
  assert.equal(typeof comparison.categoryComparisonRows, 'function');
  const changed=[{...products[0],verified:'true',supportedTeams:['Solo'],budgetTiers:['Premium']},products[3]];
  const rows=comparison.categoryComparisonRows(changed,'CRM');
  assert.match(rows[0].editorialStatus, /^Vendor-Doc Checked \(\d{4}-\d{2}-\d{2}\)$/);
  assert.match(rows[0].teamFit,/^Verify for your/);
  assert.match(rows[0].budgetFit,/^Verify for your/);
});

test('static comparison is alphabetical and never mutates original catalog', async () => {
  const comparison=await import('../src/lib/comparison.mjs');
  assert.equal(typeof comparison.categoryComparisonRows, 'function');
  const original=structuredClone(products);
  assert.deepEqual(comparison.categoryComparisonRows(products,'SEO').map(x=>x.name),['Ahrefs','Semrush']);
  assert.deepEqual(products,original);
});

test('assertUniqueProducts rejects products with missing, non-string, or empty category', () => {
  for (const category of [undefined, null, 123, '', '   ']) {
    const invalid = [{ ...products[0], category }, ...products.slice(1)];
    assert.throws(() => comparisonCategories(invalid), /Invalid product catalog/);
    assert.throws(() => categoryCandidates(invalid, 'CRM'), /Invalid product catalog/);
  }
});

test('assertUniqueProducts rejects products with missing, non-string, or empty name', () => {
  for (const name of [undefined, null, 456, '', '   ']) {
    const invalid = [{ ...products[0], name }, ...products.slice(1)];
    assert.throws(() => comparisonCategories(invalid), /Invalid product catalog/);
    assert.throws(() => categoryCandidates(invalid, 'CRM'), /Invalid product catalog/);
  }
});

