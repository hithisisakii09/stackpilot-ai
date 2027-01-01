import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRegistry } from '../src/platform/agents/registry.mjs';
import { createHandlerRegistry } from '../src/platform/orchestration/handler-registry.mjs';
import { createOrchestrator } from '../src/platform/orchestration/orchestrator-runtime.mjs';
import {
  PHASE_3_ROLE_MAP,
  computeRenewalAlerts,
  computeSnapshotTotalsByCurrency,
  diffMonthlySnapshots,
  reconcileRecurringRevenue,
  registerRecurringServiceHandlers
} from '../src/platform/recurring-service/handlers.mjs';
import { enqueueRecurringCycleWorkflow } from '../src/platform/recurring-service/pipeline.mjs';
import { validateMonthlySnapshot } from '../src/platform/recurring-service/schemas.mjs';

function makeClock(startIso = '2027-01-01T00:00:00.000Z') {
  let ms = Date.parse(startIso);
  return () => {
    const out = new Date(ms).toISOString();
    ms += 1000;
    return out;
  };
}

const ORG = 'kaveri-digital-works-demo';

const PREV_SUBS = [
  {
    vendor: 'HubSpot',
    plan: 'Starter CRM Suite',
    billingCadence: 'monthly',
    currency: 'USD',
    statedAmount: 240,
    paidSeats: 12,
    occupiedSeats: 8,
    renewalDate: '2027-01-25',
    noticeWindowDays: 10,
    sourceEvidenceRef: 'inv-hs-2026-12.pdf',
    confidence: 'invoice_verified'
  },
  {
    vendor: 'Zoho Books',
    plan: 'Standard',
    billingCadence: 'annual',
    currency: 'INR',
    statedAmount: 11988,
    paidSeats: 5,
    occupiedSeats: 5,
    renewalDate: '2027-03-15',
    noticeWindowDays: 30,
    sourceEvidenceRef: 'gst-zb-2026.pdf',
    confidence: 'invoice_verified'
  }
];

const CURR_SUBS = [
  {
    vendor: 'HubSpot',
    plan: 'Starter CRM Suite',
    billingCadence: 'monthly',
    currency: 'USD',
    statedAmount: 200,
    paidSeats: 10,
    occupiedSeats: 9,
    renewalDate: '2027-01-25',
    noticeWindowDays: 10,
    sourceEvidenceRef: 'inv-hs-2027-01.pdf',
    confidence: 'invoice_verified'
  },
  {
    vendor: 'Kinsta',
    plan: 'Single 35k',
    billingCadence: 'monthly',
    currency: 'USD',
    statedAmount: 35,
    paidSeats: null,
    occupiedSeats: null,
    renewalDate: '2027-02-20',
    noticeWindowDays: 10,
    sourceEvidenceRef: 'inv-ki-2027-01.pdf',
    confidence: 'invoice_verified'
  },
  {
    vendor: 'Zoho Books',
    plan: 'Standard',
    billingCadence: 'annual',
    currency: 'INR',
    statedAmount: 14388,
    paidSeats: 6,
    occupiedSeats: 6,
    renewalDate: '2027-03-15',
    noticeWindowDays: 30,
    sourceEvidenceRef: 'gst-zb-2027.pdf',
    confidence: 'invoice_verified'
  }
];

const PREV_SNAPSHOT = {
  organizationId: ORG,
  periodYYYYMM: '2026-12',
  asOfDate: '2026-12-01',
  subscriptions: PREV_SUBS,
  totalsByCurrency: computeSnapshotTotalsByCurrency(PREV_SUBS),
  evidenceRefs: ['inv-hs-2026-12.pdf', 'gst-zb-2026.pdf']
};

const CURR_SNAPSHOT = {
  organizationId: ORG,
  periodYYYYMM: '2027-01',
  asOfDate: '2027-01-01',
  subscriptions: CURR_SUBS,
  totalsByCurrency: computeSnapshotTotalsByCurrency(CURR_SUBS),
  evidenceRefs: ['inv-hs-2027-01.pdf', 'inv-ki-2027-01.pdf', 'gst-zb-2027.pdf']
};

const REVENUE_EVENTS = [
  { kind: 'cleared_payment', stream: 'one_time_audit', currency: 'INR', amountMinor: 499900, status: 'settled', externalStatementRef: 'upi-2026-12-01', settlementDate: '2026-12-01' },
  { kind: 'cleared_payment', stream: 'recurring_mrr', currency: 'INR', amountMinor: 299900, status: 'settled', externalStatementRef: 'upi-2027-01-01', settlementDate: '2027-01-01' },
  { kind: 'estimate', currency: 'INR', amountMinor: 499900 },
  { kind: 'pending_commission', currency: 'USD', amountMinor: 5000 },
  { kind: 'outbound_click', count: 10 }
];

const FEEDBACK = [
  { organizationId: ORG, source: 'monthly_review', sentiment: 'positive', objectionOrRequest: 'Clean CSV export made CFO review fast.', recordedAt: '2027-01-01' },
  { organizationId: ORG, source: 'monthly_review', sentiment: 'neutral', objectionOrRequest: 'Flag minimum seat bundle rules earlier.', recordedAt: '2027-01-01' }
];

test('Phase 3: full 2-month recurring cycle with Level 2 pause and owner approval', () => {
  const hr = createHandlerRegistry();
  registerRecurringServiceHandlers(hr);
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });

  const enqueued = enqueueRecurringCycleWorkflow({
    orchestrator: orch,
    workflowId: 'phase3-e2e',
    organizationId: ORG,
    previousSnapshot: PREV_SNAPSHOT,
    currentSnapshot: CURR_SNAPSHOT,
    revenueEvents: REVENUE_EVENTS,
    feedbackEntries: FEEDBACK,
    sentAlertKeys: [],
    asOfDate: '2027-01-01',
    synthetic: true
  });

  // Steps 1 & 2 (Level 1) complete, Step 3 (Level 2 reminder draft) pauses
  const run1 = orch.runUntilBlocked();
  assert.equal(run1.status.countsByStatus.COMPLETED, 2);
  assert.equal(run1.status.countsByStatus.WAITING_FOR_APPROVAL, 1);
  assert.equal(run1.status.awaitingApproval[0].taskId, 'phase3-e2e-3-reminder-draft');

  // Non-owner approval must fail closed
  assert.throws(() => {
    orch.approveTask({ taskId: 'phase3-e2e-3-reminder-draft', decidedBy: 'agent' });
  }, /owner/i);

  // Owner approves reminder draft (never sends email)
  orch.approveTask({
    taskId: 'phase3-e2e-3-reminder-draft',
    decidedBy: 'owner',
    note: 'Reviewed client reminder draft'
  });

  const run2 = orch.runUntilBlocked();
  assert.equal(run2.status.countsByStatus.COMPLETED, 6);
  assert.equal(run2.status.countsByStatus.WAITING_FOR_APPROVAL, 0);
  assert.equal(run2.status.countsByStatus.FAILED, 0);

  assert.equal(enqueued.renewalResult.alerts.length, 3);
  assert.deepEqual(Object.keys(enqueued.spendDiff.diffsByCurrency).sort(), ['INR', 'USD']);
  assert.equal(enqueued.revenueLedger.clearedMrrMinorByCurrency.INR, 299900);
  assert.equal(enqueued.revenueLedger.clearedOneTimeMinorByCurrency.INR, 499900);
  assert.match(enqueued.markdown, /CEO Recurring Service Briefing \(SYNTHETIC DEMO\)/);
  assert.match(enqueued.markdown, /Cleared Recurring MRR:/);
});

test('Phase 3: re-running with same sentAlertKeys produces 0 duplicate alerts', () => {
  const first = computeRenewalAlerts({ snapshot: CURR_SNAPSHOT, sentAlertKeys: [], asOfDate: '2027-01-01' });
  assert.ok(first.alerts.length > 0);
  const sentKeys = first.alerts.map((a) => a.dedupeKey);

  const second = computeRenewalAlerts({ snapshot: CURR_SNAPSHOT, sentAlertKeys: sentKeys, asOfDate: '2027-01-01' });
  assert.equal(second.alerts.length, 0);
  assert.equal(second.suppressedDuplicateCount, first.alerts.length);
});

test('Phase 3: refuses to mix INR and USD totals in snapshots and diffs', () => {
  assert.throws(() => {
    validateMonthlySnapshot({
      ...CURR_SNAPSHOT,
      totalsByCurrency: {
        MIXED: { monthlyEquivalent: 1000, annualizedTotal: 12000, subscriptionCount: 2 }
      }
    });
  }, /mixed currency/i);

  const diff = diffMonthlySnapshots({ previousSnapshot: PREV_SNAPSHOT, currentSnapshot: CURR_SNAPSHOT });
  assert.deepEqual(Object.keys(diff.diffsByCurrency).sort(), ['INR', 'USD']);
  assert.equal(diff.diffsByCurrency.USD.deltaAmount, -5); // -40 HubSpot + 35 Kinsta
  assert.equal(diff.diffsByCurrency.INR.deltaAmount, 200); // +2400/12 Zoho Books
  assert.equal(diff.diffsByCurrency.USD.addedVendors.length, 1);
  assert.equal(diff.diffsByCurrency.USD.seatChanges[0].deltaSeats, -2);
});

test('Phase 3: unpaid estimates, clicks, and pending commissions never count as cleared MRR', () => {
  const ledger = reconcileRecurringRevenue({
    revenueEvents: [
      { kind: 'estimate', currency: 'INR', amountMinor: 999900 },
      { kind: 'pending_commission', currency: 'USD', amountMinor: 25000 },
      { kind: 'outbound_click', count: 42 }
    ]
  });
  assert.deepEqual(ledger.clearedMrrMinorByCurrency, {});
  assert.deepEqual(ledger.totalClearedMinorByCurrency, {});
  assert.equal(ledger.unpaidEstimatesMinorByCurrency.INR, 999900);
  assert.equal(ledger.pendingCommissionsMinorByCurrency.USD, 25000);
  assert.equal(ledger.outboundClicks, 42);
});

test('Phase 3: rejects credential-like keys in snapshots', () => {
  assert.throws(() => {
    validateMonthlySnapshot({
      ...CURR_SNAPSHOT,
      apiKey: 'sk-should-be-rejected'
    });
  }, /credential|secret|rejected/i);
});

test('Phase 3: all 41 static roles remain disabled-no-handler and mapped IDs are valid', () => {
  const staticRegistry = createAgentRegistry();
  const roles = staticRegistry.list();
  assert.equal(roles.length, 41);
  assert.ok(roles.every((r) => r.enabled === false && r.status === 'disabled-no-handler'));
  const roleIds = new Set(roles.map((r) => r.id));
  for (const mappedId of Object.values(PHASE_3_ROLE_MAP)) {
    assert.ok(roleIds.has(mappedId), `Expected mapped roleId ${mappedId} in 41-role catalog`);
  }
});
