import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGoRedirectMap,
  getActiveAffiliateSlugs,
  getOutboundLink,
  hasActiveAffiliates
} from '../src/lib/outbound-links.mjs';
import { handleGoRedirectRequest } from '../worker/index.mjs';

const sampleProducts = [
  { id: 'hubspot', website: 'https://www.hubspot.com/' },
  { id: 'pipedrive', website: 'https://www.pipedrive.com/' }
];
const sampleExtended = {
  products: [
    { id: 'zoho-crm', website: 'https://www.zoho.com/crm/' }
  ]
};
const inactivePrograms = [
  { productId: 'hubspot', acceptedByProgram: false, acceptedTerms: false, trackingUrl: null },
  { productId: 'pipedrive', acceptedByProgram: true, acceptedTerms: false, trackingUrl: 'https://aff.pipedrive.example/click' }
];
const activePrograms = [
  { productId: 'hubspot', acceptedByProgram: true, acceptedTerms: true, trackingUrl: 'https://partners.hubspot.example/track' },
  { productId: 'pipedrive', acceptedByProgram: false, acceptedTerms: false, trackingUrl: null }
];

test('hasActiveAffiliates and getActiveAffiliateSlugs toggle strictly on approval + terms + https trackingUrl', () => {
  assert.equal(hasActiveAffiliates(inactivePrograms), false);
  assert.deepEqual(getActiveAffiliateSlugs(inactivePrograms), []);
  assert.equal(hasActiveAffiliates([{ productId: 'hubspot', acceptedByProgram: true, acceptedTerms: true, trackingUrl: 'http://insecure.example/x' }]), false);

  assert.equal(hasActiveAffiliates(activePrograms), true);
  assert.deepEqual(getActiveAffiliateSlugs(activePrograms), ['hubspot']);
});

test('getOutboundLink sets proper href and rel for inactive, active, and unknown slugs', () => {
  const inactiveLink = getOutboundLink('hubspot', {
    products: sampleProducts,
    extendedCatalog: sampleExtended,
    programs: inactivePrograms
  });
  assert.deepEqual(inactiveLink, {
    href: '/go/hubspot',
    destinationUrl: 'https://www.hubspot.com/',
    isAffiliate: false,
    rel: 'noopener noreferrer'
  });

  const activeLink = getOutboundLink('hubspot', {
    products: sampleProducts,
    extendedCatalog: sampleExtended,
    programs: activePrograms
  });
  assert.deepEqual(activeLink, {
    href: '/go/hubspot',
    destinationUrl: 'https://partners.hubspot.example/track',
    isAffiliate: true,
    rel: 'sponsored noopener noreferrer'
  });

  assert.equal(getOutboundLink('unknown-vendor', { products: sampleProducts, extendedCatalog: sampleExtended, programs: activePrograms }), null);
  assert.equal(getOutboundLink('https://evil.com', { products: sampleProducts, extendedCatalog: sampleExtended, programs: activePrograms }), null);
});

test('Worker /go/[slug] returns 302 with noindex headers for known vendors and 404 for unknown/open-redirect attempts', async () => {
  const inactiveMap = buildGoRedirectMap({ products: sampleProducts, extendedCatalog: sampleExtended, programs: inactivePrograms });
  const res = handleGoRedirectRequest(new Request('https://stackpilotai.app/go/hubspot', { method: 'GET' }), inactiveMap);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), 'https://www.hubspot.com/');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal(res.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  const activeMap = buildGoRedirectMap({ products: sampleProducts, extendedCatalog: sampleExtended, programs: activePrograms });
  const activeRes = handleGoRedirectRequest(new Request('https://stackpilotai.app/go/HUBSPOT/', { method: 'HEAD' }), activeMap);
  assert.equal(activeRes.status, 302);
  assert.equal(activeRes.headers.get('Location'), 'https://partners.hubspot.example/track');

  const unknownRes = handleGoRedirectRequest(new Request('https://stackpilotai.app/go/unknown-vendor', { method: 'GET' }), activeMap);
  assert.equal(unknownRes.status, 404);
  assert.deepEqual(await unknownRes.json(), { error: 'unknown_vendor_slug' });

  const evilRes = handleGoRedirectRequest(new Request('https://stackpilotai.app/go/https://evil.com', { method: 'GET' }), activeMap);
  assert.equal(evilRes.status, 404);
});

test('Live catalog activates Cloudways affiliate link on /go/cloudways with sponsored rel', () => {
  assert.equal(hasActiveAffiliates(), true);
  assert.deepEqual(getActiveAffiliateSlugs(), ['cloudways']);

  const link = getOutboundLink('cloudways');
  assert.deepEqual(link, {
    href: '/go/cloudways',
    destinationUrl: 'https://www.cloudways.com/en/?id=2258216',
    isAffiliate: true,
    rel: 'sponsored noopener noreferrer'
  });

  const liveMap = buildGoRedirectMap();
  const res = handleGoRedirectRequest(new Request('https://stackpilotai.app/go/cloudways', { method: 'GET' }), liveMap);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), 'https://www.cloudways.com/en/?id=2258216');
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
});

function walkHtmlFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkHtmlFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      results.push(full);
    }
  }
  return results;
}

test('Built dist HTML pages never contradict /disclosure/ when affiliates are active', () => {
  const distDir = path.resolve('dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    return;
  }
  if (!hasActiveAffiliates()) {
    return;
  }
  const contradictory = /no (?:active )?affiliate(?: tracking)? links|no paid placements or (?:active )?affiliate/i;
  const htmlFiles = walkHtmlFiles(distDir);
  assert.ok(htmlFiles.length > 0, 'expected built HTML files in dist/');
  const offenders = [];
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    // Strip <script> and <style> blocks so we only test visible/rendered/meta text
    const visible = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
    const match = visible.match(contradictory);
    if (match) {
      offenders.push(`${path.relative(distDir, file)}: "${match[0]}"`);
    }
  }
  assert.deepEqual(offenders, [], `Found contradictory affiliate disclaimers in dist/: ${offenders.join('; ')}`);
});
