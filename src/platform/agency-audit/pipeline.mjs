/**
 * Phase 2 — Agency Audit Workflow pipeline builder & revenue tracking hook.
 * Strictly reuses Phase 1 & Phase 1B orchestrator modules without rewriting them.
 */
import { summarizeRevenueEvents } from '../orchestration/workflow-contracts.mjs';
import { AUTONOMY_LEVELS } from '../orchestration/workflow-contracts.mjs';
import {
  PHASE_2_ROLE_MAP,
  analyzeSubscriptions,
  buildAndVerifyAuditReport,
  crossReferenceCatalog
} from './handlers.mjs';
import { OFFER_TIERS } from './schemas.mjs';

/**
 * Enqueues the full 7-step agency audit workflow into the Phase 1B orchestrator:
 *  1. Lead qualification (Level 1)
 *  2. Outreach draft (Level 2 — pauses at WAITING_FOR_APPROVAL)
 *  3. Subscription intake validator (Level 1)
 *  4. Spend & license analyzer (Level 1)
 *  5. Vendor alternative & pricing check (Level 1)
 *  6. Audit report & evidence QA gate (Level 1)
 *  7. Final report delivery gate (Level 2 — pauses at WAITING_FOR_APPROVAL)
 */
export function enqueueAgencyAuditWorkflow({
  orchestrator,
  workflowId = 'agency-audit-pilot',
  organizationId = 'stackpilot-ai',
  prospect,
  subscriptions,
  offerTier = 'spend_audit_2999',
  asOfDate,
  synthetic = false,
  now
}) {
  const datePart = asOfDate || (typeof now === 'string' ? now.slice(0, 10) : new Date().toISOString().slice(0, 10));
  const analysis = analyzeSubscriptions(subscriptions, { asOfDate: datePart });
  const alternativeChecks = crossReferenceCatalog(analysis.inventory);
  const { report, markdown } = buildAndVerifyAuditReport({
    prospectName: prospect.name,
    offerTier,
    analysis,
    alternativeChecks,
    synthetic
  });

  const result = orchestrator.enqueueWorkflow({
    workflowId,
    organizationId,
    steps: [
      {
        taskId: `${workflowId}-1-qualify`,
        roleId: PHASE_2_ROLE_MAP.leadQualification,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: datePart,
        input: prospect
      },
      {
        taskId: `${workflowId}-2-outreach`,
        roleId: PHASE_2_ROLE_MAP.outreachDraft,
        autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
        windowBucket: datePart,
        input: { prospect, offerTier }
      },
      {
        taskId: `${workflowId}-3-intake`,
        roleId: PHASE_2_ROLE_MAP.intakeValidator,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: datePart,
        input: { subscriptions }
      },
      {
        taskId: `${workflowId}-4-spend`,
        roleId: PHASE_2_ROLE_MAP.spendAnalyzer,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: datePart,
        input: { subscriptions, asOfDate: datePart }
      },
      {
        taskId: `${workflowId}-5-alternatives`,
        roleId: PHASE_2_ROLE_MAP.alternativeCheck,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: datePart,
        input: { subscriptions: analysis.inventory }
      },
      {
        taskId: `${workflowId}-6-qa-report`,
        roleId: PHASE_2_ROLE_MAP.reportQaGate,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: datePart,
        input: { prospectName: prospect.name, offerTier, analysis, alternativeChecks, synthetic }
      },
      {
        taskId: `${workflowId}-7-delivery`,
        roleId: PHASE_2_ROLE_MAP.reportDelivery,
        autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
        windowBucket: datePart,
        outputRef: `artifacts/tmp/${workflowId}-report.md`,
        input: { report, markdown }
      }
    ]
  });

  return Object.freeze({
    ...result,
    report,
    markdown
  });
}

/**
 * Summarizes pilot offer revenue using Phase 1's cleared-only ledger rule.
 * Unpaid proposals/drafts stay in estimatedValueMinorByCurrency; clearedRevenue stays 0.
 */
export function summarizePilotRevenue({
  offerTier = 'spend_audit_2999',
  settledPayment = null
} = {}) {
  const offer = OFFER_TIERS[offerTier] || OFFER_TIERS.spend_audit_2999;
  const events = [
    { kind: 'estimate', currency: 'INR', amountMinor: offer.priceINR * 100 }
  ];
  if (settledPayment) {
    events.push({
      kind: 'cleared_payment',
      currency: settledPayment.currency || 'INR',
      amountMinor: settledPayment.amountMinor,
      status: settledPayment.status,
      externalStatementRef: settledPayment.externalStatementRef,
      settlementDate: settledPayment.settlementDate
    });
  }
  return summarizeRevenueEvents(events);
}
