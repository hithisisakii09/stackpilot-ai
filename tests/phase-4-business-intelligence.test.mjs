import test from 'node:test';
import assert from 'node:assert/strict';
import operatingPolicy from '../config/operating-policy.json' with { type: 'json' };
import affiliatePrograms from '../src/data/affiliate-programs.json' with { type: 'json' };
import { createAgentRegistry } from '../src/platform/agents/registry.mjs';
import { createHandlerRegistry } from '../src/platform/orchestration/handler-registry.mjs';
import { createOrchestrator } from '../src/platform/orchestration/orchestrator-runtime.mjs';
import { loadPhase1PolicyStatus } from '../src/platform/orchestration/workflow-contracts.mjs';
import {
  PHASE_4_ROLE_MAP,
  analyzeFunnel,
  analyzeMarketAndCompetitors,
  compareOperatingCostsToClearedRevenue,
  registerBusinessIntelligenceHandlers
} from '../src/platform/business-intelligence/handlers.mjs';
import { enqueueBusinessIntelligenceWorkflow } from '../src/platform/business-intelligence/pipeline.mjs';

function makeClock(startIso = '2027-01-01T00:00:00.000Z') {
  let ms = Date.parse(startIso);
  return () => {
    const out = new Date(ms).toISOString();
    ms += 1000;
    return out;
  };
}

const SAMPLE_SIGNALS = [
  {
    source: 'public-vendor-docs',
    category: 'pricing',
    observation: 'Managed WordPress hosts increasingly bill overages per GB or visit tier.',
    evidenceRef: 'src/data/verified-vendor-facts.json',
    observedAt: '2026-12-20',
    confidence: 'high'
  }
];

const SAMPLE_BENCHMARKS = [
  {
    name: 'Legacy Comparison Blog',
    positioning: 'Generic affiliate listicles',
    pricingModelOrNull: 'Affiliate commission',
    differentiator: 'High editorial volume, opaque rankings',
    sourceUrl: 'https://example.com/benchmark-old',
    checkedAt: '2026-09-01' // > 90 days old as of 2027-01-01
  },
  {
    name: 'Modern SaaS Spend Platform',
    positioning: 'Enterprise procurement SaaS',
    pricingModelOrNull: 'Custom annual contract',
    differentiator: 'Requires SSO/accounting integration',
    sourceUrl: 'https://example.com/benchmark-fresh',
    checkedAt: '2026-12-15' // fresh
  }
];

const SAMPLE_FUNNEL = {
  prospects: 20,
  contacted: 10,
  conversations: 4,
  offersPresented: 2,
  paidPilots: 1,
  recurringCustomers: 0,
  objections: [
    'Need proof of value before paying ₹4,999.',
    'Do not want to share vendor logins or passwords.'
  ]
};

test('Phase 4: full end-to-end BI workflow with Level 2 executive packet gate', () => {
  const hr = createHandlerRegistry();
  registerBusinessIntelligenceHandlers(hr);
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });

  const enqueued = enqueueBusinessIntelligenceWorkflow({
    orchestrator: orch,
    workflowId: 'phase4-e2e',
    organizationId: 'stackpilot-ai',
    marketSignals: SAMPLE_SIGNALS,
    competitorBenchmarks: SAMPLE_BENCHMARKS,
    funnelSnapshot: SAMPLE_FUNNEL,
    costEntries: [{ item: 'Cloudflare Workers Free', category: 'hosting', currency: 'INR', monthlyAmountMinor: 0 }],
    revenueEvents: [
      { kind: 'cleared_payment', currency: 'INR', amountMinor: 299900, status: 'settled', externalStatementRef: 'upi-2027-01', settlementDate: '2027-01-01' },
      { kind: 'estimate', currency: 'INR', amountMinor: 499900 },
      { kind: 'pending_commission', currency: 'USD', amountMinor: 5000 }
    ],
    blockedSources: [{ vendorId: 'cloudways', url: 'https://www.cloudways.com/en/pricing.php' }],
    activeRecurringAlerts: [{ vendor: 'Semrush', renewalDate: '2027-02-20' }],
    policy: operatingPolicy,
    affiliatePrograms,
    asOfDate: '2027-01-01',
    synthetic: true
  });

  // Steps 1-4 (Level 1) complete, Step 5 (Level 2 executive packet) pauses
  const run1 = orch.runUntilBlocked();
  assert.equal(run1.status.countsByStatus.COMPLETED, 4);
  assert.equal(run1.status.countsByStatus.WAITING_FOR_APPROVAL, 1);
  assert.equal(run1.status.awaitingApproval[0].taskId, 'phase4-e2e-5-executive-packet');

  // Non-owner approval fails closed
  assert.throws(() => {
    orch.approveTask({ taskId: 'phase4-e2e-5-executive-packet', decidedBy: 'agent' });
  }, /owner/i);

  // Owner approves executive packet
  orch.approveTask({
    taskId: 'phase4-e2e-5-executive-packet',
    decidedBy: 'owner',
    note: 'Reviewed unified BI packet'
  });

  const run2 = orch.runUntilBlocked();
  assert.equal(run2.status.countsByStatus.COMPLETED, 5);
  assert.equal(run2.status.countsByStatus.WAITING_FOR_APPROVAL, 0);
  assert.equal(run2.status.countsByStatus.FAILED, 0);
  assert.ok(enqueued.report.topNextActions.length <= 5);
  assert.ok(enqueued.report.topNextActions.length > 0);
  assert.match(enqueued.markdown, /Unified Business Intelligence Report \(SYNTHETIC DEMO\)/);
  assert.match(enqueued.markdown, /Top 5 Next Actions/);
  assert.match(enqueued.markdown, /policy-vs-affiliate-programs-mismatch/);
});

test('Phase 4: division-by-zero funnel stages return unknown, never NaN or Infinity', () => {
  const zeroFunnel = analyzeFunnel({
    funnelSnapshot: {
      prospects: 0,
      contacted: 0,
      conversations: 0,
      offersPresented: 0,
      paidPilots: 0,
      recurringCustomers: 0,
      objections: []
    }
  });
  for (const val of Object.values(zeroFunnel.rates)) {
    assert.equal(val, 'unknown');
    assert.equal(Number.isNaN(val), false);
  }
});

test('Phase 4: unpaid pilots, pending commissions, and clicks never offset operating costs', () => {
  const res = compareOperatingCostsToClearedRevenue({
    costEntries: [
      { item: 'Domain renewal allocation', category: 'infra', currency: 'INR', monthlyAmountMinor: 10000 },
      { item: 'Optional API budget', category: 'api', currency: 'USD', monthlyAmountMinor: 500 }
    ],
    revenueEvents: [
      { kind: 'estimate', currency: 'INR', amountMinor: 499900 },
      { kind: 'pending_commission', currency: 'USD', amountMinor: 10000 },
      { kind: 'outbound_click', count: 120 }
    ]
  });
  assert.deepEqual(Object.keys(res.marginByCurrency).sort(), ['INR', 'USD']);
  assert.equal(res.marginByCurrency.INR.clearedRevenueMinor, 0);
  assert.equal(res.marginByCurrency.INR.netClearedMarginMinor, -10000);
  assert.equal(res.marginByCurrency.USD.clearedRevenueMinor, 0);
  assert.equal(res.marginByCurrency.USD.netClearedMarginMinor, -500);
  assert.equal(res.zeroCostBudgetRespected, false);
});

test('Phase 4: flags stale competitor benchmarks (> 90 days old)', () => {
  const intel = analyzeMarketAndCompetitors({
    marketSignals: SAMPLE_SIGNALS,
    competitorBenchmarks: SAMPLE_BENCHMARKS,
    asOfDate: '2027-01-01'
  });
  assert.equal(intel.staleBenchmarkCount, 1);
  assert.deepEqual(intel.staleBenchmarkNames, ['Legacy Comparison Blog']);
});

test('Phase 4: policy mismatch surfaces transparently without mutating config', () => {
  const status = loadPhase1PolicyStatus(operatingPolicy, affiliatePrograms);
  assert.equal(operatingPolicy.affiliateActivationApproved, false);
  assert.equal(status.discrepancies.some((d) => d.code === 'policy-vs-affiliate-programs-mismatch'), true);
});

test('Phase 4: all 41 static roles remain disabled-no-handler and mapped IDs are valid', () => {
  const staticRegistry = createAgentRegistry();
  const roles = staticRegistry.list();
  assert.equal(roles.length, 41);
  assert.ok(roles.every((r) => r.enabled === false && r.status === 'disabled-no-handler'));
  const roleIds = new Set(roles.map((r) => r.id));
  for (const mappedId of Object.values(PHASE_4_ROLE_MAP)) {
    assert.ok(roleIds.has(mappedId), `Expected mapped roleId ${mappedId} in 41-role catalog`);
  }
});
