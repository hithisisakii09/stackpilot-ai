/**
 * Phase 3 — Recurring Service Automation workflow pipeline builder.
 * Strictly reuses Phase 1 & Phase 1B orchestrator modules without rewriting them.
 */
import { AUTONOMY_LEVELS } from '../orchestration/workflow-contracts.mjs';
import {
  PHASE_3_ROLE_MAP,
  analyzeCustomerFeedback,
  buildCeoRecurringBriefing,
  computeRenewalAlerts,
  diffMonthlySnapshots,
  reconcileRecurringRevenue
} from './handlers.mjs';

/**
 * Enqueues the 6-step recurring service cycle workflow:
 *  1. Renewal Intelligence Monitor (Level 1)
 *  2. Monthly Spend & Seat Diff (Level 1)
 *  3. Customer Reminder Draft (Level 2 — pauses at WAITING_FOR_APPROVAL)
 *  4. Customer Success & Feedback Analyzer (Level 1)
 *  5. Revenue Reconciliation (Level 1)
 *  6. Executive CEO Recurring Briefing (Level 1)
 */
export function enqueueRecurringCycleWorkflow({
  orchestrator,
  workflowId = 'phase3-recurring-cycle',
  organizationId,
  previousSnapshot,
  currentSnapshot,
  revenueEvents = [],
  feedbackEntries = [],
  sentAlertKeys = [],
  asOfDate,
  activeRecurringClients = 1,
  synthetic = false
}) {
  const effectiveAsOf = asOfDate || currentSnapshot.asOfDate;
  const period = currentSnapshot.periodYYYYMM;

  const renewalResult = computeRenewalAlerts({
    snapshot: currentSnapshot,
    sentAlertKeys,
    asOfDate: effectiveAsOf
  });
  const spendDiff = diffMonthlySnapshots({ previousSnapshot, currentSnapshot });
  const feedbackSummary = analyzeCustomerFeedback(feedbackEntries);
  const revenueLedger = reconcileRecurringRevenue({ revenueEvents });
  const { briefing, markdown } = buildCeoRecurringBriefing({
    organizationId,
    periodYYYYMM: period,
    asOfDate: effectiveAsOf,
    activeRecurringClients,
    renewalResult,
    spendDiff,
    feedbackSummary,
    revenueLedger,
    synthetic
  });

  const enqueued = orchestrator.enqueueWorkflow({
    workflowId,
    organizationId,
    steps: [
      {
        taskId: `${workflowId}-1-renewals`,
        roleId: PHASE_3_ROLE_MAP.renewalMonitor,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: period,
        input: { snapshot: currentSnapshot, sentAlertKeys, asOfDate: effectiveAsOf }
      },
      {
        taskId: `${workflowId}-2-spend-diff`,
        roleId: PHASE_3_ROLE_MAP.spendDiff,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: period,
        input: { previousSnapshot, currentSnapshot }
      },
      {
        taskId: `${workflowId}-3-reminder-draft`,
        roleId: PHASE_3_ROLE_MAP.customerReminderDraft,
        autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
        windowBucket: period,
        input: { organizationId, periodYYYYMM: period, renewalResult, spendDiff }
      },
      {
        taskId: `${workflowId}-4-feedback`,
        roleId: PHASE_3_ROLE_MAP.feedbackAnalyzer,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: period,
        input: { feedbackEntries }
      },
      {
        taskId: `${workflowId}-5-revenue`,
        roleId: PHASE_3_ROLE_MAP.revenueReconciliation,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: period,
        input: { revenueEvents }
      },
      {
        taskId: `${workflowId}-6-ceo-briefing`,
        roleId: PHASE_3_ROLE_MAP.ceoBriefing,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: period,
        outputRef: `artifacts/tmp/${workflowId}-briefing.md`,
        input: {
          organizationId,
          periodYYYYMM: period,
          asOfDate: effectiveAsOf,
          activeRecurringClients,
          renewalResult,
          spendDiff,
          feedbackSummary,
          revenueLedger,
          synthetic
        }
      }
    ]
  });

  return Object.freeze({
    ...enqueued,
    renewalResult,
    spendDiff,
    feedbackSummary,
    revenueLedger,
    briefing,
    markdown
  });
}
