import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

test('guide and comparison routes use static, CSP-safe channel preview cards', () => {
  if (!existsSync(new URL('../dist/index.html', import.meta.url))) return;
  const guide = readFileSync(new URL('../dist/guides/crm-data-export-and-portability-guide/index.html', import.meta.url), 'utf8');
  const compare = readFileSync(new URL('../dist/compare/hubspot-vs-pipedrive/index.html', import.meta.url), 'utf8');
  const routes = [guide, compare];
  for (const html of routes) {
    assert.match(html, /https:\/\/www\.youtube\.com\/@StackpilotAI/);
    assert.match(html, /target="_blank"[^>]*rel="noopener noreferrer"/);
    assert.doesNotMatch(html, /<iframe|i\.ytimg\.com/i);
  }
});

test('Short preview only links an uploaded Short after its history record becomes public', () => {
  const component = readFileSync(new URL('../src/components/ShortPreview.astro', import.meta.url), 'utf8');
  assert.match(component, /upload\.privacyStatus === 'public'/);
  assert.match(component, /shorts/);
  assert.match(component, /https:\/\/www\.youtube\.com\/@StackpilotAI/);
});
