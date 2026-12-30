import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const CHANNEL_SHORTS_URL = 'https://www.youtube.com/channel/UCccUqEQbSl8r_tDfcZsieeQ/shorts';

test('guide and comparison routes use static, CSP-safe Short preview cards and never link private Shorts', () => {
  if (!existsSync(new URL('../dist/index.html', import.meta.url))) return;

  // Private Shorts must fall back to the verified channel Shorts URL
  const privateGuideA = readFileSync(new URL('../dist/guides/crm-data-export-and-portability-guide/index.html', import.meta.url), 'utf8');
  const privateGuideB = readFileSync(new URL('../dist/guides/seo-tool-team-seat-pricing-guide/index.html', import.meta.url), 'utf8');
  const guidesIndex = readFileSync(new URL('../dist/guides/index.html', import.meta.url), 'utf8');
  const compareIndex = readFileSync(new URL('../dist/compare/index.html', import.meta.url), 'utf8');

  for (const html of [privateGuideA, privateGuideB, guidesIndex, compareIndex]) {
    assert.ok(html.includes(CHANNEL_SHORTS_URL), 'Expected verified channel Shorts fallback URL');
    assert.match(html, /target="_blank"[^>]*rel="noopener noreferrer"/);
    assert.doesNotMatch(html, /<iframe|i\.ytimg\.com/i);
    assert.equal(html.includes('1oiv2GxJX-Y'), false, 'Private Short 1oiv2GxJX-Y must not be linked publicly');
    assert.equal(html.includes('RsXIp7F4iFU'), false, 'Private Short RsXIp7F4iFU must not be linked publicly');
    assert.equal(html.includes('@StackpilotAI'), false, 'Unverified @StackpilotAI handle must not remain');
  }

  // Exact public comparison Short (targetType: "comparison") matches compare route
  const hubspotZoho = readFileSync(new URL('../dist/compare/hubspot-vs-zoho-crm/index.html', import.meta.url), 'utf8');
  assert.ok(hubspotZoho.includes('https://youtube.com/shorts/TqeFMWEKCOw'));
  assert.doesNotMatch(hubspotZoho, /<iframe|i\.ytimg\.com/i);

  // Comparison page without an exact comparison Short falls back to matching public pair guide Short
  const kinstaCloudways = readFileSync(new URL('../dist/compare/kinsta-vs-cloudways/index.html', import.meta.url), 'utf8');
  assert.ok(kinstaCloudways.includes('https://youtube.com/shorts/kfsIdSWtLLA'));
  assert.doesNotMatch(kinstaCloudways, /<iframe|i\.ytimg\.com/i);
});

test('Short preview only links an uploaded Short after its history record becomes public', () => {
  const component = readFileSync(new URL('../src/components/ShortPreview.astro', import.meta.url), 'utf8');
  assert.match(component, /upload\.privacyStatus === 'public'/);
  assert.match(component, /uploadType === 'compare' \|\| uploadType === 'comparison'/);
  assert.ok(component.includes(CHANNEL_SHORTS_URL));
  assert.equal(component.includes('@StackpilotAI'), false);
});
