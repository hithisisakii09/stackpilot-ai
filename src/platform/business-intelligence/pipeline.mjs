/**
 * Phase 4 — Unified Business Intelligence workflow pipeline builder.
 * Strictly reuses Phases 1, 1B, 2, and 3 modules without duplicating or rewriting them.
 */
import { AUTONOMY_LEVELS, loadPhase1PolicyStatus } from '../orchestration/workflow-contracts.mjs';
import {
  PHASE_4_ROLE_MAP,
  analyzeFunnel,
  analyzeMarketAndCompetitors,
  buildUnifiedBusinessReport,
  compareOperatingCostsToClearedRevenue,
  prioritizeTopNextActions
} from './handlers.mjs';

/**
 * Enqueues the 5-step Business Intelligence packet workflow:
 *  1. Market & Competitor Intelligence (Level 1)
 *  2. Funnel & Conversion Analyzer (Level 1)
 *  3. Operating Cost vs. Cleared Revenue Check (Level 1)
 *  4. Unified Action Prioritizer (Level 1)
 *  5. Owner Executive Packet Gate (Level 2 — pauses at WAITING_FOR_APPROVAL)
 */
export function enqueueBusinessIntelligenceWorkflow({
  orchestrator,
  workflowId = 'phase4-bi-packet',
  organizationId = 'stackpilot-ai',
  marketSignals = [],
  competitorBenchmarks = [],
  funnelSnapshot,
  costEntries = [],
  revenueEvents = [],
  blockedSources = [],
  activeRecurringAlerts = [],
  pendingApprovalsCount = 0,
  policy,
  affiliatePrograms,
  asOfDate,
  synthetic = false
}) {
  const policyStatus = loadPhase1PolicyStatus(policy, affiliatePrograms);
  const marketIntel = analyzeMarketAndCompetitors({ marketSignals, competitorBenchmarks, asOfDate });
  const funnelHealth = analyzeFunnel({ funnelSnapshot });
  const revenueVsCosts = compareOperatingCostsToClearedRevenue({ costEntries, revenueEvents });
  const topNextActions = prioritizeTopNextActions({
    funnelHealth,
    marketIntel,
    policyStatus,
    blockedSources,
    activeRecurringAlerts,
    pendingApprovalsCount
  });
  const { report, markdown } = buildUnifiedBusinessReport({
    organizationId,
    asOfDate,
    marketIntel,
    funnelHealth,
    revenueVsCosts,
    topNextActions,
    blockedSources,
    activeRecurringAlerts,
    policyStatus,
    synthetic
  });

  const enqueued = orchestrator.enqueueWorkflow({
    workflowId,
    organizationId,
    steps: [
      {
        taskId: `${workflowId}-1-market-intel`,
        roleId: PHASE_4_ROLE_MAP.marketIntel,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: asOfDate,
        input: { marketSignals, competitorBenchmarks, asOfDate }
      },
      {
        taskId: `${workflowId}-2-funnel`,
        roleId: PHASE_4_ROLE_MAP.funnelAnalyzer,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: asOfDate,
        input: { funnelSnapshot }
      },
      {
        taskId: `${workflowId}-3-cost-vs-revenue`,
        roleId: PHASE_4_ROLE_MAP.costVsRevenue,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: asOfDate,
        input: { costEntries, revenueEvents }
      },
      {
        taskId: `${workflowId}-4-prioritizer`,
        roleId: PHASE_4_ROLE_MAP.actionPrioritizer,
        autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
        windowBucket: asOfDate,
        input: {
          funnelHealth,
          marketIntel,
          policyStatus,
          blockedSources,
          activeRecurringAlerts,
          pendingApprovalsCount
        }
      },
      {
        taskId: `${workflowId}-5-executive-packet`,
        roleId: PHASE_4_ROLE_MAP.executivePacketGate,
        autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
        windowBucket: asOfDate,
        outputRef: `artifacts/tmp/${workflowId}-report.md`,
        input: {
          organizationId,
          asOfDate,
          marketIntel,
          funnelHealth,
          revenueVsCosts,
          topNextActions,
          blockedSources,
          activeRecurringAlerts,
          policyStatus,
          synthetic
        }
      }
    ]
  });

  return Object.freeze({
    ...enqueued,
    report,
    markdown
  });
}
