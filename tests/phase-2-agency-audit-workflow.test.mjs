import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRegistry } from '../src/platform/agents/registry.mjs';
import { createHandlerRegistry } from '../src/platform/orchestration/handler-registry.mjs';
import { createOrchestrator } from '../src/platform/orchestration/orchestrator-runtime.mjs';
import {
  PHASE_2_ROLE_MAP,
  analyzeSubscriptions,
  buildAndVerifyAuditReport,
  crossReferenceCatalog,
  registerAgencyAuditHandlers,
  scoreAgencyProspect
} from '../src/platform/agency-audit/handlers.mjs';
import {
  enqueueAgencyAuditWorkflow,
  summarizePilotRevenue
} from '../src/platform/agency-audit/pipeline.mjs';
import { validateSubscriptionRecord } from '../src/platform/agency-audit/schemas.mjs';

function makeClock(startIso = '2027-01-01T00:00:00.000Z') {
  let ms = Date.parse(startIso);
  return () => {
    const out = new Date(ms).toISOString();
    ms += 1000;
    return out;
  };
}

const SAMPLE_PROSPECT = {
  name: 'Lotus Web Studio (SYNTHETIC)',
  category: 'Web Development & SEO Agency',
  teamSize: 12,
  domain: 'lotus-demo.example',
  region: 'India - Pune',
  estimatedSaasTools: 5,
  contactChannel: 'email'
};

const SAMPLE_SUBSCRIPTIONS = [
  {
    vendor: 'HubSpot',
    plan: 'Starter CRM',
    billingCadence: 'monthly',
    currency: 'USD',
    statedAmount: 240,
    paidSeats: 12,
    occupiedSeats: 8,
    renewalDate: '2027-01-25',
    noticeWindowDays: 10,
    sourceEvidenceRef: 'inv-hs-01.pdf',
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
    sourceEvidenceRef: 'inv-zb-01.pdf',
    confidence: 'invoice_verified'
  },
  {
    vendor: 'Custom Unlisted Tool',
    plan: 'Team',
    billingCadence: 'unknown',
    currency: 'INR',
    statedAmount: 5000,
    paidSeats: 10,
    occupiedSeats: 6,
    renewalDate: 'unknown',
    noticeWindowDays: null,
    sourceEvidenceRef: 'intake-row-3',
    confidence: 'client_stated'
  }
];

test('Phase 2: full end-to-end 7-step agency audit workflow with Level 2 gates', () => {
  const registry = createHandlerRegistry();
  registerAgencyAuditHandlers(registry);
  const orchestrator = createOrchestrator({ handlerRegistry: registry, clock: makeClock() });

  const { report, markdown } = enqueueAgencyAuditWorkflow({
    orchestrator,
    workflowId: 'phase2-e2e',
    organizationId: 'stackpilot-ai',
    prospect: SAMPLE_PROSPECT,
    subscriptions: SAMPLE_SUBSCRIPTIONS,
    offerTier: 'optimization_audit_4999',
    asOfDate: '2027-01-01',
    synthetic: true
  });

  // Step 1 (Level 1) runs, Step 2 (Level 2 outreach) pauses
  const run1 = orchestrator.runUntilBlocked();
  assert.equal(run1.status.countsByStatus.COMPLETED, 1);
  assert.equal(run1.status.countsByStatus.WAITING_FOR_APPROVAL, 1);
  assert.equal(run1.status.awaitingApproval[0].taskId, 'phase2-e2e-2-outreach');

  // Non-owner approval must fail closed
  assert.throws(() => {
    orchestrator.approveTask({ taskId: 'phase2-e2e-2-outreach', decidedBy: 'agent' });
  }, /owner/i);

  // Owner approves outreach draft (never sends email)
  orchestrator.approveTask({
    taskId: 'phase2-e2e-2-outreach',
    decidedBy: 'owner',
    note: 'Reviewed draft locally'
  });

  // Step 2 completes, Steps 3-6 (Level 1) run, Step 7 (Level 2 delivery) pauses
  const run2 = orchestrator.runUntilBlocked();
  assert.equal(run2.status.countsByStatus.COMPLETED, 6);
  assert.equal(run2.status.countsByStatus.WAITING_FOR_APPROVAL, 1);
  assert.equal(run2.status.awaitingApproval[0].taskId, 'phase2-e2e-7-delivery');

  // Owner approves report delivery gate
  orchestrator.approveTask({
    taskId: 'phase2-e2e-7-delivery',
    decidedBy: 'owner',
    note: 'QA verified; ready for manual handoff'
  });

  const run3 = orchestrator.runUntilBlocked();
  assert.equal(run3.status.countsByStatus.COMPLETED, 7);
  assert.equal(run3.status.countsByStatus.WAITING_FOR_APPROVAL, 0);
  assert.equal(run3.status.countsByStatus.FAILED, 0);
  assert.equal(report.qaPassed, true);
  assert.match(markdown, /Agency Software Spend Audit Report \(SYNTHETIC DEMO\)/);
  assert.match(markdown, /Annualized Spend Totals by Currency \(Never Mixed\)/);
  assert.ok(run3.status.auditLog.length >= 10);
});

test('Phase 2: rejects credential-like keys in subscription intake', () => {
  for (const badField of ['password', 'apiKey', 'cardNumber', 'cvv', 'token']) {
    assert.throws(() => {
      validateSubscriptionRecord({
        vendor: 'Test',
        billingCadence: 'monthly',
        currency: 'USD',
        statedAmount: 100,
        sourceEvidenceRef: 'inv-1',
        [badField]: 'secret-value'
      });
    }, /credential|secret|rejected/i);
  }
});

test('Phase 2: keeps INR and USD strictly separated and preserves unknown fields', () => {
  const analysis = analyzeSubscriptions(SAMPLE_SUBSCRIPTIONS, { asOfDate: '2027-01-01' });
  assert.deepEqual(Object.keys(analysis.totalsByCurrency).sort(), ['INR', 'USD']);
  assert.equal(analysis.totalsByCurrency.USD.annualizedTotal, 2880);
  assert.equal(analysis.totalsByCurrency.INR.annualizedTotal, 11988);
  assert.equal(analysis.unknownCadenceCount, 1);

  const unknownRow = analysis.inventory.find((r) => r.vendor === 'Custom Unlisted Tool');
  assert.equal(unknownRow.billingCadence, 'unknown');
  assert.equal(unknownRow.annualizedAmount, null);
  assert.equal(unknownRow.renewalDate, 'unknown');
});

test('Phase 2: QA gate blocks mismatched math and unreferenced savings claims', () => {
  const analysis = analyzeSubscriptions(SAMPLE_SUBSCRIPTIONS, { asOfDate: '2027-01-01' });
  const alternativeChecks = crossReferenceCatalog(analysis.inventory);

  // Tampered totals must fail closed
  const badTotalsAnalysis = {
    ...analysis,
    totalsByCurrency: {
      ...analysis.totalsByCurrency,
      USD: { ...analysis.totalsByCurrency.USD, annualizedTotal: 9999 }
    }
  };
  assert.throws(() => {
    buildAndVerifyAuditReport({
      prospectName: SAMPLE_PROSPECT.name,
      analysis: badTotalsAnalysis,
      alternativeChecks
    });
  }, /math mismatch/i);

  // Finding claiming savings without evidenceRef must fail closed
  const badFindingAnalysis = {
    ...analysis,
    findings: [
      {
        category: 'unused_seats',
        title: 'Unbacked claim',
        vendor: 'HubSpot',
        evidenceRef: '',
        assumptionNote: 'guessed',
        estimatedAnnualSavingsOrNull: 500,
        currency: 'USD',
        priority: 'high'
      }
    ]
  };
  assert.throws(() => {
    buildAndVerifyAuditReport({
      prospectName: SAMPLE_PROSPECT.name,
      analysis: badFindingAnalysis,
      alternativeChecks
    });
  }, /evidenceRef/i);
});

test('Phase 2: unpaid pilot offer shows zero cleared revenue', () => {
  const summary = summarizePilotRevenue({ offerTier: 'spend_audit_2999' });
  assert.deepEqual(summary.clearedRevenueMinorByCurrency, {});
  assert.equal(summary.estimatedValueMinorByCurrency.INR, 299900);
});

test('Phase 2: all 41 static roles remain disabled-no-handler and mapped IDs are valid', () => {
  const staticRegistry = createAgentRegistry();
  const roles = staticRegistry.list();
  assert.equal(roles.length, 41);
  for (const role of roles) {
    assert.equal(role.enabled, false);
    assert.equal(role.status, 'disabled-no-handler');
  }
  const roleIds = new Set(roles.map((r) => r.id));
  for (const mappedId of Object.values(PHASE_2_ROLE_MAP)) {
    assert.ok(roleIds.has(mappedId), `Expected mapped roleId ${mappedId} in 41-role catalog`);
  }
});

test('Phase 2: prospect scorer is deterministic and recommends appropriate offer tier', () => {
  const high = scoreAgencyProspect(SAMPLE_PROSPECT);
  assert.equal(high.score, 100);
  assert.equal(high.tier, 'qualified_high');
  assert.equal(high.recommendedOffer, 'optimization_audit_4999');
});
