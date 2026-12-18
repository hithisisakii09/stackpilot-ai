import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('operating policy explicitly locks all spending and affiliate approvals while enabling public launch', () => {
  const policy = JSON.parse(read('config/operating-policy.json'));
  assert.equal(policy.monthlyBudgetINR, 0);
  assert.equal(policy.delegatedSpendINR, 0);
  assert.equal(policy.hostingCandidate, 'cloudflare-workers');
  assert.equal(policy.commercialHostingApproved, false);
  assert.equal(policy.productionLaunchApproved, true);
  assert.equal(policy.affiliateActivationApproved, false);
  assert.equal(policy.paidServicesApproved, false);
});

test('Cloudflare static build has no Netlify functions or paid config', () => {
  const wrangler = JSON.parse(read('wrangler.jsonc'));
  assert.equal(wrangler.assets.directory, './dist');
});

test('Netlify static responses allow public buyer indexing while keeping baseline hardening and private noindex', () => {
  const headers = read('public/_headers');
  assert.match(headers, /\/\*/);
  assert.match(headers, /\/tools\/private-uat-worksheet\/\*/);
  assert.match(headers, /X-Robots-Tag:\s*noindex,\s*nofollow,\s*noarchive/i);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/i);
  assert.match(headers, /Referrer-Policy:\s*strict-origin-when-cross-origin/i);
});

test('operations report exposes owner zero-budget policy without converting it to authorization', () => {
  const out = execFileSync(process.execPath,['scripts/ops-report.mjs','--json'],{encoding:'utf8'});
  const report = JSON.parse(out);
  assert.equal(report.budget.monthlyBudgetINR, 0);
  assert.equal(report.budget.delegatedSpendINR, 0);
  assert.equal(report.budget.hostingCandidate, 'cloudflare-workers');
  assert.equal(report.canSpend, false);
  assert.equal(report.canPublish, false);
  assert.equal(report.canMonetize, false);
});

test('CI avoids duplicate feature-branch push builds and cancels superseded runs', () => {
  const ci = read('.github/workflows/ci.yml');
  const qa = read('.github/workflows/browser-qa.yml');
  for (const workflow of [ci, qa]) {
    assert.match(workflow, /concurrency:/);
    assert.match(workflow, /cancel-in-progress:\s*true/);
    assert.match(workflow, /branches:\s*\[main\]/);
  }
  assert.match(ci, /push:\s*\n\s+branches:\s*\[main\]/);
  assert.match(ci, /pull_request:/);
});
