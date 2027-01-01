import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAgentRegistry } from '../src/platform/agents/registry.mjs';
import {
  AUTONOMY_LEVELS,
  BLOCKED_SOURCE_RESOLUTIONS,
  TASK_STATUSES,
  buildBlockedSourceQueueItems,
  computeIdempotencyKey,
  computeScopeDigest,
  createInMemoryTaskLedger,
  loadPhase1PolicyStatus,
  parseApprovalRecord,
  parseBlockedSourceItem,
  parseWorkflowTask,
  resolveAutonomyLevel,
  resolveBlockedSourceItem,
  summarizeRevenueEvents,
  transitionTaskStatus,
  verifyApprovalForTask
} from '../src/platform/orchestration/workflow-contracts.mjs';

const operatingPolicy = JSON.parse(
  readFileSync(new URL('../config/operating-policy.json', import.meta.url), 'utf8')
);
const affiliatePrograms = JSON.parse(
  readFileSync(new URL('../src/data/affiliate-programs.json', import.meta.url), 'utf8')
);

const NOW = '2027-01-01T10:00:00.000Z';
const EXPIRES = '2027-01-08T10:00:00.000Z';

function makeTask(overrides = {}) {
  return {
    schemaVersion: 1,
    taskId: 'task-2027-01-01-agent1',
    workflowId: 'vendor-doc-refresh',
    roleId: 'pricing-intelligence-agent',
    organizationId: 'stackpilot-ai',
    status: 'QUEUED',
    autonomyLevel: 1,
    idempotencyKey: computeIdempotencyKey({
      workflowId: 'vendor-doc-refresh',
      roleId: 'pricing-intelligence-agent',
      inputRef: 'src/data/verified-vendor-facts.json#hubspot-vs-pipedrive',
      windowBucket: '2027-01-01'
    }),
    inputRef: 'src/data/verified-vendor-facts.json#hubspot-vs-pipedrive',
    outputRef: 'artifacts/tasks/task-2027-01-01-agent1.json',
    attempts: 0,
    maxAttempts: 3,
    lastError: null,
    approvalRef: null,
    createdAt: '2027-01-01T02:30:00.000Z',
    updatedAt: '2027-01-01T02:30:00.000Z',
    completedAt: null,
    ...overrides
  };
}

test('41-role inventory remains intact and all roles stay disabled with zero cost', () => {
  const registry = createAgentRegistry();
  const roles = registry.list();
  assert.equal(roles.length, 41);
  assert.ok(roles.every((r) => r.enabled === false && r.status === 'disabled-no-handler' && r.costINR === 0));
  assert.throws(() => parseWorkflowTask(makeTask({ roleId: 'nonexistent-agent' })), /41-role/);
});

test('3-tier autonomy boundary maps allowed, approval, legal/prohibited, and unknown fail-closed', () => {
  assert.equal(resolveAutonomyLevel('research-market'), AUTONOMY_LEVELS.AUTONOMOUS);
  assert.equal(resolveAutonomyLevel('draft-content'), AUTONOMY_LEVELS.AUTONOMOUS);
  assert.equal(resolveAutonomyLevel('run-tests'), AUTONOMY_LEVELS.AUTONOMOUS);

  assert.equal(resolveAutonomyLevel('publish-content'), AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED);
  assert.equal(resolveAutonomyLevel('send-brand-proposal'), AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED);
  assert.equal(resolveAutonomyLevel('merge-protected-pr'), AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED);

  assert.equal(resolveAutonomyLevel('accept-commercial-agreement'), AUTONOMY_LEVELS.NEVER_DELEGATED);
  assert.equal(resolveAutonomyLevel('unlock-publishing'), AUTONOMY_LEVELS.NEVER_DELEGATED);
  assert.equal(resolveAutonomyLevel('spend-money'), AUTONOMY_LEVELS.NEVER_DELEGATED);
  assert.equal(resolveAutonomyLevel('unknown-arbitrary-action'), AUTONOMY_LEVELS.NEVER_DELEGATED);
});

test('Level 3 tasks fail closed immediately and cannot be queued or run', () => {
  assert.throws(
    () => parseWorkflowTask(makeTask({ autonomyLevel: 3, status: 'QUEUED' })),
    /Level 3/
  );
  assert.throws(
    () => parseWorkflowTask(makeTask({ autonomyLevel: 3, status: 'WAITING_FOR_APPROVAL' })),
    /Level 3/
  );
  const cancelled = parseWorkflowTask(makeTask({
    autonomyLevel: 3,
    status: 'CANCELLED',
    completedAt: NOW,
    updatedAt: NOW
  }));
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(Object.isFrozen(cancelled), true);
});

test('Level 2 task requires valid, non-expired, scope-matching owner approval before RUNNING', () => {
  const scopeDigest = computeScopeDigest({ recipient: 'partners@kinsta.example', subject: 'Doc check' });
  const waiting = parseWorkflowTask(makeTask({
    taskId: 'task-agent4-kinsta',
    workflowId: 'vendor-outreach',
    autonomyLevel: 2,
    status: 'WAITING_FOR_APPROVAL'
  }));
  const approval = parseApprovalRecord({
    schemaVersion: 1,
    approvalId: 'appr-2027-01-01-001',
    taskId: 'task-agent4-kinsta',
    decision: 'APPROVED',
    decidedBy: 'owner',
    scopeDigest,
    decidedAt: '2027-01-01T09:00:00.000Z',
    expiresAt: EXPIRES,
    note: 'Approved single initial note.'
  });

  // Missing approval fails closed
  assert.throws(() => transitionTaskStatus(waiting, 'RUNNING', { now: NOW }), /requires owner approval/);
  // Scope mismatch fails closed
  assert.throws(
    () => transitionTaskStatus(waiting, 'RUNNING', {
      now: NOW,
      approval,
      expectedScopeDigest: computeScopeDigest({ recipient: 'other@kinsta.example' })
    }),
    /approval-scope-mismatch/
  );
  // Expired approval fails closed
  assert.equal(
    verifyApprovalForTask(approval, waiting, { expectedScopeDigest: scopeDigest, now: '2027-01-09T00:00:00.000Z' }).reason,
    'approval-expired'
  );
  // Non-owner decision fails closed
  assert.throws(() => parseApprovalRecord({ ...approval, decidedBy: 'agent' }), /Only owner/);

  // Valid approval permits WAITING_FOR_APPROVAL -> RUNNING
  const running = transitionTaskStatus(waiting, 'RUNNING', {
    now: NOW,
    approval,
    expectedScopeDigest: scopeDigest
  });
  assert.equal(running.status, 'RUNNING');
  assert.equal(running.approvalRef, 'appr-2027-01-01-001');
  assert.equal(running.attempts, 1);
});

test('retries only allow transient errors within maxAttempts and redact secrets in lastError', () => {
  const queued = parseWorkflowTask(makeTask());
  const running = transitionTaskStatus(queued, 'RUNNING', { now: NOW });
  const failedPermanent = transitionTaskStatus(running, 'FAILED', {
    now: '2027-01-01T10:01:00.000Z',
    error: { code: 'bad-input', message: 'Bearer sk-secret1234567890abcd rejected', retryable: false, at: '2027-01-01T10:01:00.000Z' }
  });
  assert.equal(failedPermanent.lastError.message.includes('sk-secret1234567890abcd'), false);
  assert.throws(() => transitionTaskStatus(failedPermanent, 'QUEUED', { now: '2027-01-01T10:02:00.000Z' }), /Permanent failure/);

  const failedTransient = transitionTaskStatus(running, 'FAILED', {
    now: '2027-01-01T10:01:00.000Z',
    error: { code: 'rate-limit', message: 'Temporary 429', retryable: true, at: '2027-01-01T10:01:00.000Z' }
  });
  const requeued = transitionTaskStatus(failedTransient, 'QUEUED', { now: '2027-01-01T10:02:00.000Z' });
  assert.equal(requeued.status, 'QUEUED');
  assert.deepEqual(TASK_STATUSES.includes(requeued.status), true);
});

test('idempotent task ledger deduplicates repeated idempotencyKey submissions', () => {
  const ledger = createInMemoryTaskLedger();
  const first = ledger.enqueue(makeTask());
  const second = ledger.enqueue(makeTask({ taskId: 'task-2027-01-01-dup' }));
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.task.taskId, first.task.taskId);
  assert.equal(ledger.list().length, 1);
});

test('blocked-source review queue preserves priorCheckedAt and enforces explicit human resolution', () => {
  const items = buildBlockedSourceQueueItems(
    {
      results: [
        {
          url: 'https://www.cloudways.com/en/pricing.php',
          status: 'blocked_by_bot_protection',
          httpStatus: 403,
          errorCode: 'blocked_by_bot_protection',
          references: [{ productId: 'cloudways' }]
        },
        {
          url: 'https://kinsta.com/wordpress-hosting/',
          status: 'unchanged',
          httpStatus: 200
        }
      ]
    },
    {
      fingerprints: {
        urls: {
          'https://www.cloudways.com/en/pricing.php': { lastCheckedAt: '2026-11-27T02:30:00.000Z' }
        }
      },
      now: NOW
    }
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'awaiting_manual_review');
  assert.equal(items[0].priorCheckedAt, '2026-11-27');
  assert.equal(items[0].manualVerifiedBy, null);
  assert.deepEqual(BLOCKED_SOURCE_RESOLUTIONS, ['confirmed_unchanged', 'updated_facts', 'replaced_url', 'retired_claim']);

  assert.throws(
    () => parseBlockedSourceItem({ ...items[0], status: 'resolved', resolution: 'confirmed_unchanged' }),
    /requires resolution, manualVerifiedBy/
  );
  const resolved = resolveBlockedSourceItem(items[0], {
    resolution: 'confirmed_unchanged',
    manualVerifiedBy: 'owner',
    manualVerifiedAt: NOW
  });
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.priorCheckedAt, '2026-11-27');
});

test('revenue ledger strictly separates cleared real payments from estimates, clicks, and pending commissions', () => {
  const empty = summarizeRevenueEvents([]);
  assert.equal(empty.telemetryStatus, 'not_connected');
  assert.equal(empty.outboundClicks, null);
  assert.deepEqual(empty.clearedRevenueMinorByCurrency, {});

  const summary = summarizeRevenueEvents([
    { kind: 'outbound_click', count: 42 },
    { kind: 'estimate', currency: 'USD', amountMinor: 50000 },
    { kind: 'pending_commission', currency: 'USD', amountMinor: 12000 },
    {
      kind: 'cleared_payment',
      currency: 'USD',
      amountMinor: 3500,
      status: 'settled',
      externalStatementRef: 'CW-STMT-2027-01',
      settlementDate: '2027-01-01'
    }
  ], { telemetryConnected: true });

  assert.equal(summary.outboundClicks, 42);
  assert.deepEqual(summary.estimatedValueMinorByCurrency, { USD: 50000 });
  assert.deepEqual(summary.pendingCommissionsMinorByCurrency, { USD: 12000 });
  assert.deepEqual(summary.clearedRevenueMinorByCurrency, { USD: 3500 });

  assert.throws(
    () => summarizeRevenueEvents([
      { kind: 'cleared_payment', currency: 'USD', amountMinor: 1000, status: 'pending', externalStatementRef: 'X', settlementDate: '2027-01-01' }
    ]),
    /status: settled/
  );
  assert.throws(
    () => summarizeRevenueEvents([
      { kind: 'cleared_payment', currency: 'USD', amountMinor: 1000, status: 'settled', externalStatementRef: '', settlementDate: '2027-01-01' }
    ]),
    /externalStatementRef/
  );
});

test('policy loader surfaces affiliateActivationApproved=false vs active affiliate-programs.json mismatch without mutating either', () => {
  const status = loadPhase1PolicyStatus(operatingPolicy, affiliatePrograms);
  assert.equal(status.monthlyBudgetINR, 0);
  assert.equal(status.delegatedSpendINR, 0);
  assert.equal(status.hostingCandidate, 'cloudflare-workers');
  assert.equal(status.affiliateActivationApproved, false);
  assert.deepEqual(status.activeAffiliateSlugs, ['cloudways']);
  assert.equal(status.discrepancies.length, 1);
  assert.equal(status.discrepancies[0].code, 'policy-vs-affiliate-programs-mismatch');
  assert.match(status.discrepancies[0].message, /cloudways/);
  assert.match(status.discrepancies[0].message, /No new affiliate programs are activated automatically/);
});
