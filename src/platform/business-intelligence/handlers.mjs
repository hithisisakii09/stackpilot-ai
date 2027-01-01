/**
 * Phase 4 — Deterministic, zero-cost Business Intelligence & Unified Ops handlers.
 * Registered exclusively via src/platform/orchestration/handler-registry.mjs
 * using exact verified role IDs from src/platform/agents/roles.mjs.
 * All 41 static roles remain enabled: false / status: 'disabled-no-handler'.
 */
import {
  AUTONOMY_LEVELS,
  loadPhase1PolicyStatus,
  summarizeRevenueEvents
} from '../orchestration/workflow-contracts.mjs';
import {
  validateCompetitorBenchmark,
  validateFunnelSnapshot,
  validateMarketSignal,
  validateOperatingCostLedger,
  validateUnifiedBusinessReport
} from './schemas.mjs';

export const PHASE_4_ROLE_MAP = Object.freeze({
  marketIntel: 'competitor-intelligence-agent',
  funnelAnalyzer: 'customer-segmentation-agent',
  costVsRevenue: 'business-performance-agent',
  actionPrioritizer: 'planning-and-prioritization-agent',
  executivePacketGate: 'chief-orchestration-agent'
});

const STALE_BENCHMARK_DAYS = 90;

function safeRate(numerator, denominator) {
  if (!Number.isFinite(denominator) || denominator <= 0) return 'unknown';
  return Number(((numerator / denominator) * 100).toFixed(1));
}

function daysBetween(fromIso, toIso) {
  const fromMs = Date.parse(`${fromIso}T00:00:00.000Z`);
  const toMs = Date.parse(`${toIso}T00:00:00.000Z`);
  return Math.floor((toMs - fromMs) / (24 * 60 * 60 * 1000));
}

/**
 * Step 1 (Level 1): Market & Competitor Intelligence.
 * Summarizes supplied MarketSignal and CompetitorBenchmark records and flags stale benchmarks (> 90 days).
 */
export function analyzeMarketAndCompetitors({ marketSignals = [], competitorBenchmarks = [], asOfDate }) {
  const signals = marketSignals.map((s, i) => validateMarketSignal(s, i));
  const benchmarks = competitorBenchmarks.map((b, i) => validateCompetitorBenchmark(b, i));

  const enrichedBenchmarks = benchmarks.map((b) => {
    const ageDays = daysBetween(b.checkedAt, asOfDate);
    return {
      ...b,
      ageDays,
      stale: ageDays > STALE_BENCHMARK_DAYS
    };
  });

  const staleBenchmarks = enrichedBenchmarks.filter((b) => b.stale);
  return {
    asOfDate,
    signalCount: signals.length,
    signals,
    benchmarkCount: enrichedBenchmarks.length,
    benchmarks: enrichedBenchmarks,
    staleBenchmarkCount: staleBenchmarks.length,
    staleBenchmarkNames: staleBenchmarks.map((b) => b.name)
  };
}

/**
 * Step 2 (Level 1): Funnel & Conversion Analyzer.
 * Computes stage-to-stage conversion rates (returning 'unknown' for 0/0, never NaN/Infinity)
 * and clusters verbatim prospect objections by theme.
 */
export function analyzeFunnel({ funnelSnapshot }) {
  const f = validateFunnelSnapshot(funnelSnapshot);
  const rates = {
    contactedRatePct: safeRate(f.contacted, f.prospects),
    conversationRatePct: safeRate(f.conversations, f.contacted),
    offerRatePct: safeRate(f.offersPresented, f.conversations),
    pilotCloseRatePct: safeRate(f.paidPilots, f.offersPresented),
    recurringRetentionPct: safeRate(f.recurringCustomers, f.paidPilots)
  };

  const themes = new Map();
  for (const obj of f.objections) {
    const low = obj.toLowerCase();
    let theme = 'other_objection';
    if (/\b(price|cost|budget|fee|free|expensive)\b/.test(low)) theme = 'pricing_budget';
    else if (/\b(trust|security|login|privacy|invoice|redact)\b/.test(low)) theme = 'trust_and_privacy';
    else if (/\b(time|busy|later|priority|bandwidth)\b/.test(low)) theme = 'timing_bandwidth';
    else if (/\b(value|roi|proof|case|example)\b/.test(low)) theme = 'proof_and_roi';
    if (!themes.has(theme)) themes.set(theme, { theme, count: 0, examples: [] });
    const b = themes.get(theme);
    b.count += 1;
    if (b.examples.length < 3) b.examples.push(obj);
  }

  return {
    counts: f,
    rates,
    objectionThemes: [...themes.values()].sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme))
  };
}

/**
 * Step 3 (Level 1): Operating Cost vs. Cleared Revenue Check.
 * Never mixes INR + USD and never counts unpaid pilots, clicks, or pending commissions as profit.
 */
export function compareOperatingCostsToClearedRevenue({
  costEntries = [],
  revenueEvents = [],
  telemetryConnected = false
}) {
  const costLedger = validateOperatingCostLedger(costEntries);
  const revenueSummary = summarizeRevenueEvents(revenueEvents, { telemetryConnected });

  const currencies = [...new Set([
    ...Object.keys(costLedger.totalsMinorByCurrency),
    ...Object.keys(revenueSummary.clearedRevenueMinorByCurrency)
  ])].sort();

  const marginByCurrency = {};
  for (const cur of currencies) {
    const clearedMinor = revenueSummary.clearedRevenueMinorByCurrency[cur] || 0;
    const costMinor = costLedger.totalsMinorByCurrency[cur] || 0;
    marginByCurrency[cur] = {
      currency: cur,
      clearedRevenueMinor: clearedMinor,
      operatingCostMinor: costMinor,
      netClearedMarginMinor: clearedMinor - costMinor
    };
  }

  return {
    costLedger,
    revenueSummary,
    marginByCurrency,
    zeroCostBudgetRespected: Object.values(costLedger.totalsMinorByCurrency).every((v) => v === 0)
  };
}

/**
 * Step 4 (Level 1): Unified Action Prioritizer.
 * Ranks at most the Top 5 next owner actions across pending approvals, blocked sources,
 * stale benchmarks, policy mismatches, recurring renewals, and funnel bottlenecks.
 */
export function prioritizeTopNextActions({
  funnelHealth,
  marketIntel,
  policyStatus,
  blockedSources = [],
  activeRecurringAlerts = [],
  pendingApprovalsCount = 0
}) {
  const candidates = [];

  if (pendingApprovalsCount > 0) {
    candidates.push({
      priority: 'critical',
      score: 100,
      area: 'governance',
      action: `Review and decide ${pendingApprovalsCount} pending Level 2 owner approval gate(s) before external action.`
    });
  }

  if (blockedSources.length > 0) {
    candidates.push({
      priority: 'high',
      score: 90,
      area: 'evidence',
      action: `Manually verify ${blockedSources.length} bot-blocked official vendor URL(s) in Agent 1 review queue (${blockedSources.map((b) => b.vendorId || b.url).slice(0, 3).join(', ')}).`
    });
  }

  if (activeRecurringAlerts.length > 0) {
    candidates.push({
      priority: 'high',
      score: 85,
      area: 'recurring',
      action: `Action ${activeRecurringAlerts.length} open renewal notice alert(s) before client notice deadlines expire.`
    });
  }

  if (funnelHealth.counts.prospects > 0 && funnelHealth.counts.conversations === 0) {
    candidates.push({
      priority: 'high',
      score: 80,
      area: 'revenue_funnel',
      action: `Fix top-of-funnel conversion: ${funnelHealth.counts.prospects} prospects tracked with 0 conversations yet — tighten outreach offer hook.`
    });
  } else if (funnelHealth.counts.offersPresented > 0 && funnelHealth.counts.paidPilots === 0) {
    candidates.push({
      priority: 'high',
      score: 78,
      area: 'revenue_funnel',
      action: `Close first paid pilot: ${funnelHealth.counts.offersPresented} offers presented with 0 paid pilots — address top objection theme.`
    });
  }

  if (policyStatus.discrepancies && policyStatus.discrepancies.length > 0) {
    candidates.push({
      priority: 'medium',
      score: 65,
      area: 'policy',
      action: `Reconcile policy mismatch: ${policyStatus.discrepancies[0].code} (affiliateActivationApproved=${policyStatus.affiliateActivationApproved} vs active [${policyStatus.activeAffiliateSlugs.join(', ')}]).`
    });
  }

  if (marketIntel.staleBenchmarkCount > 0) {
    candidates.push({
      priority: 'medium',
      score: 55,
      area: 'market_intel',
      action: `Refresh ${marketIntel.staleBenchmarkCount} stale competitor benchmark(s) older than 90 days (${marketIntel.staleBenchmarkNames.slice(0, 3).join(', ')}).`
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.area.localeCompare(b.area));
  return candidates.slice(0, 5).map((item, idx) => ({
    rank: idx + 1,
    priority: item.priority,
    area: item.area,
    action: item.action
  }));
}

function formatMinorMap(mapObj) {
  const entries = Object.entries(mapObj || {});
  if (entries.length === 0) return 'none (0)';
  return entries.map(([cur, minor]) => `${cur} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).join(' · ');
}

export function renderUnifiedBusinessReportMarkdown(report) {
  const f = report.funnelHealth.counts;
  const r = report.funnelHealth.rates;
  const lines = [
    `# Unified Business Intelligence Report${report.synthetic ? ' (SYNTHETIC DEMO)' : ''}`,
    '',
    `**Organization:** ${report.organizationId}  `,
    `**As-of Date:** ${report.asOfDate}  `,
    `**Zero-Cost Budget Respected:** ${report.revenueVsCosts.zeroCostBudgetRespected ? 'YES' : 'NO (paid cost entries detected)'}`,
    '',
    '## Top 5 Next Actions',
    ...(report.topNextActions.length > 0
      ? report.topNextActions.map((a) => `${a.rank}. **[${a.priority.toUpperCase()} / ${a.area}]** ${a.action}`)
      : ['1. No urgent actions flagged in this snapshot.']),
    '',
    '## Cleared Revenue vs. Operating Costs (Never Mixed)',
    '| Currency | Cleared Revenue | Operating Costs | Net Cleared Margin |',
    '| --- | ---: | ---: | ---: |'
  ];

  const margins = Object.values(report.revenueVsCosts.marginByCurrency || {});
  if (margins.length === 0) {
    lines.push('| unknown | 0.00 | 0.00 | 0.00 |');
  } else {
    for (const m of margins) {
      lines.push(`| ${m.currency} | ${m.currency} ${(m.clearedRevenueMinor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} | ${m.currency} ${(m.operatingCostMinor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} | ${m.currency} ${(m.netClearedMarginMinor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} |`);
    }
  }

  lines.push(
    '',
    `- **Unpaid Estimates / Proposals (excluded from margin):** ${formatMinorMap(report.revenueVsCosts.revenueSummary.estimatedValueMinorByCurrency)}`,
    `- **Pending Affiliate Commissions (excluded from margin):** ${formatMinorMap(report.revenueVsCosts.revenueSummary.pendingCommissionsMinorByCurrency)}`,
    `- **Outbound Clicks:** ${report.revenueVsCosts.revenueSummary.outboundClicks ?? 'not_connected'}`,
    '',
    '## Funnel Health',
    `| Stage | Count | Conversion from Previous |`,
    '| --- | ---: | ---: |',
    `| Prospects | ${f.prospects} | — |`,
    `| Contacted | ${f.contacted} | ${r.contactedRatePct === 'unknown' ? 'unknown' : `${r.contactedRatePct}%`} |`,
    `| Conversations | ${f.conversations} | ${r.conversationRatePct === 'unknown' ? 'unknown' : `${r.conversationRatePct}%`} |`,
    `| Offers Presented | ${f.offersPresented} | ${r.offerRatePct === 'unknown' ? 'unknown' : `${r.offerRatePct}%`} |`,
    `| Paid Pilots | ${f.paidPilots} | ${r.pilotCloseRatePct === 'unknown' ? 'unknown' : `${r.pilotCloseRatePct}%`} |`,
    `| Recurring Customers | ${f.recurringCustomers} | ${r.recurringRetentionPct === 'unknown' ? 'unknown' : `${r.recurringRetentionPct}%`} |`,
    '',
    '## Policy & Evidence Queue Status',
    `- **Blocked Vendor Sources (Manual Review):** ${report.blockedSources.length}`,
    `- **Open Recurring Alerts:** ${report.activeRecurringAlerts.length}`,
    `- **Stale Competitor Benchmarks (>90d):** ${report.marketIntel.staleBenchmarkCount}`,
    `- **Policy Discrepancies:** ${report.policyStatus.discrepancies.length}${report.policyStatus.discrepancies.length > 0 ? ` (${report.policyStatus.discrepancies.map((d) => d.code).join(', ')})` : ''}`,
    '',
    '## Verification Boundary',
    '- Only settled cleared payments (with externalStatementRef & settlementDate) count toward revenue and margin.',
    '- Missing or zero-denominator rates are reported as "unknown", never NaN% or fabricated metrics.',
    '- INR and USD are never summed together.'
  );
  if (report.synthetic) {
    lines.push('- SYNTHETIC DEMO DATA: All funnel, benchmark, and payment values above are fictional for dry-run verification.');
  }
  return lines.join('\n') + '\n';
}

export function buildUnifiedBusinessReport({
  organizationId,
  asOfDate,
  marketIntel,
  funnelHealth,
  revenueVsCosts,
  topNextActions,
  blockedSources = [],
  activeRecurringAlerts = [],
  policyStatus,
  synthetic = false
}) {
  const report = validateUnifiedBusinessReport({
    synthetic: Boolean(synthetic),
    organizationId,
    asOfDate,
    marketIntel,
    funnelHealth,
    revenueVsCosts,
    topNextActions,
    blockedSources,
    activeRecurringAlerts,
    policyStatus
  });
  return {
    report,
    markdown: renderUnifiedBusinessReportMarkdown(report)
  };
}

/**
 * Registers all 5 Phase 4 deterministic handlers into a runtime HandlerRegistry.
 */
export function registerBusinessIntelligenceHandlers(handlerRegistry) {
  handlerRegistry.registerHandler(PHASE_4_ROLE_MAP.marketIntel, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Boolean(inp.asOfDate && Array.isArray(inp.marketSignals) && Array.isArray(inp.competitorBenchmarks)),
    validateOutput: (out) => typeof out.signalCount === 'number' && typeof out.staleBenchmarkCount === 'number',
    handler: ({ input }) => analyzeMarketAndCompetitors(input)
  });

  handlerRegistry.registerHandler(PHASE_4_ROLE_MAP.funnelAnalyzer, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => { validateFunnelSnapshot(inp.funnelSnapshot); return true; },
    validateOutput: (out) => Boolean(out.counts && out.rates && Array.isArray(out.objectionThemes)),
    handler: ({ input }) => analyzeFunnel(input)
  });

  handlerRegistry.registerHandler(PHASE_4_ROLE_MAP.costVsRevenue, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Array.isArray(inp.costEntries) && Array.isArray(inp.revenueEvents),
    validateOutput: (out) => Boolean(out.costLedger && out.revenueSummary && out.marginByCurrency),
    handler: ({ input }) => compareOperatingCostsToClearedRevenue(input)
  });

  handlerRegistry.registerHandler(PHASE_4_ROLE_MAP.actionPrioritizer, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Boolean(inp.funnelHealth && inp.marketIntel && inp.policyStatus),
    validateOutput: (out) => Array.isArray(out.topNextActions) && out.topNextActions.length <= 5,
    handler: ({ input }) => ({
      topNextActions: prioritizeTopNextActions(input)
    })
  });

  handlerRegistry.registerHandler(PHASE_4_ROLE_MAP.executivePacketGate, {
    autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
    mode: 'dry-run',
    validateInput: (inp) => Boolean(inp.organizationId && inp.asOfDate && inp.funnelHealth && inp.revenueVsCosts && inp.policyStatus),
    validateOutput: (out) => Boolean(out.report && typeof out.markdown === 'string' && out.markdown.length > 40),
    handler: ({ input }) => buildUnifiedBusinessReport(input)
  });

  return handlerRegistry;
}
