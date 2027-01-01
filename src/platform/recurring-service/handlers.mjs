/**
 * Phase 3 — Deterministic, zero-cost Recurring Service Automation handlers.
 * Registered exclusively via src/platform/orchestration/handler-registry.mjs
 * using exact verified role IDs from src/platform/agents/roles.mjs.
 * All 41 static roles remain enabled: false / status: 'disabled-no-handler'.
 */
import { AUTONOMY_LEVELS, summarizeRevenueEvents } from '../orchestration/workflow-contracts.mjs';
import {
  assertNoCredentialsOrSecrets,
  roundMoney,
  validateCeoRecurringBriefing,
  validateCustomerFeedbackEntry,
  validateMonthlySnapshot,
  validateRenewalAlert,
  validateSpendDiff
} from './schemas.mjs';

export const PHASE_3_ROLE_MAP = Object.freeze({
  renewalMonitor: 'seasonal-intelligence-agent',
  spendDiff: 'pricing-intelligence-agent',
  customerReminderDraft: 'partnership-preparation-agent',
  feedbackAnalyzer: 'customer-research-agent',
  revenueReconciliation: 'revenue-forecasting-agent',
  ceoBriefing: 'business-performance-agent'
});

function buildDedupeKey(organizationId, vendor, renewalDate, riskBucket) {
  return [
    String(organizationId).trim().toLowerCase(),
    String(vendor).trim().toLowerCase().replace(/\s+/g, '-'),
    renewalDate,
    riskBucket
  ].join('|');
}

function monthlyAmount(sub) {
  if (sub.statedAmount === null || sub.billingCadence === 'unknown') return null;
  return sub.billingCadence === 'annual' ? roundMoney(sub.statedAmount / 12) : roundMoney(sub.statedAmount);
}

/**
 * Helper: builds a validated MonthlySnapshot totalsByCurrency object strictly separated by currency.
 */
export function computeSnapshotTotalsByCurrency(subscriptions) {
  const totals = {};
  for (const sub of subscriptions) {
    if (sub.currency === 'UNKNOWN' || sub.statedAmount === null || sub.billingCadence === 'unknown') continue;
    const m = monthlyAmount(sub);
    const a = sub.billingCadence === 'annual' ? roundMoney(sub.statedAmount) : roundMoney(sub.statedAmount * 12);
    if (!totals[sub.currency]) {
      totals[sub.currency] = { monthlyEquivalent: 0, annualizedTotal: 0, subscriptionCount: 0 };
    }
    totals[sub.currency].monthlyEquivalent = roundMoney(totals[sub.currency].monthlyEquivalent + m);
    totals[sub.currency].annualizedTotal = roundMoney(totals[sub.currency].annualizedTotal + a);
    totals[sub.currency].subscriptionCount += 1;
  }
  return totals;
}

/**
 * Step 1 (Level 1): Renewal Intelligence Monitor.
 * Computes 30/60/90-day notice-window alerts with deterministic dedupeKey.
 * Already-sent keys in `sentAlertKeys` are suppressed so the same alert never fires twice.
 */
export function computeRenewalAlerts({ snapshot, sentAlertKeys = [], asOfDate }) {
  const validated = validateMonthlySnapshot(snapshot);
  const effectiveAsOf = asOfDate || validated.asOfDate;
  const asOfMs = Date.parse(`${effectiveAsOf}T00:00:00.000Z`);
  if (Number.isNaN(asOfMs)) throw new Error(`Invalid asOfDate: ${effectiveAsOf}`);

  const sentSet = new Set(sentAlertKeys);
  const alerts = [];
  let suppressedDuplicateCount = 0;

  for (const sub of validated.subscriptions) {
    if (!sub.renewalDate || sub.renewalDate === 'unknown') continue;
    const renewMs = Date.parse(`${sub.renewalDate}T00:00:00.000Z`);
    const daysUntilRenewal = Math.ceil((renewMs - asOfMs) / (24 * 60 * 60 * 1000));
    if (daysUntilRenewal < 0) continue;

    const noticeDays = sub.noticeWindowDays ?? 0;
    const daysUntilNotice = daysUntilRenewal - noticeDays;
    let riskBucket = null;
    if (daysUntilNotice <= 30) riskBucket = 'within_30_days';
    else if (daysUntilNotice <= 60) riskBucket = 'within_60_days';
    else if (daysUntilNotice <= 90) riskBucket = 'within_90_days';
    else continue;

    const dedupeKey = buildDedupeKey(validated.organizationId, sub.vendor, sub.renewalDate, riskBucket);
    if (sentSet.has(dedupeKey)) {
      suppressedDuplicateCount += 1;
      continue;
    }

    alerts.push(validateRenewalAlert({
      alertId: `ren-${dedupeKey.replace(/[^a-z0-9-]/g, '_')}`,
      organizationId: validated.organizationId,
      vendor: sub.vendor,
      renewalDate: sub.renewalDate,
      noticeWindowDays: sub.noticeWindowDays,
      daysUntilNotice,
      riskBucket,
      dedupeKey,
      status: 'open'
    }));
  }

  alerts.sort((a, b) => a.daysUntilNotice - b.daysUntilNotice || a.vendor.localeCompare(b.vendor));
  return {
    organizationId: validated.organizationId,
    asOfDate: effectiveAsOf,
    alerts,
    suppressedDuplicateCount
  };
}

/**
 * Step 2 (Level 1): Monthly Spend & Seat Diff.
 * Compares previous vs. current MonthlySnapshot strictly per currency (never mixing INR + USD).
 */
export function diffMonthlySnapshots({ previousSnapshot, currentSnapshot }) {
  const prev = validateMonthlySnapshot(previousSnapshot);
  const curr = validateMonthlySnapshot(currentSnapshot);
  if (prev.organizationId !== curr.organizationId) {
    throw new Error('Cannot diff snapshots across different organizations');
  }

  const currencies = new Set([
    ...Object.keys(prev.totalsByCurrency),
    ...Object.keys(curr.totalsByCurrency),
    ...prev.subscriptions.map((s) => s.currency).filter((c) => c !== 'UNKNOWN'),
    ...curr.subscriptions.map((s) => s.currency).filter((c) => c !== 'UNKNOWN')
  ]);

  const diffsByCurrency = {};
  for (const currency of [...currencies].sort()) {
    const prevSubs = prev.subscriptions.filter((s) => s.currency === currency);
    const currSubs = curr.subscriptions.filter((s) => s.currency === currency);
    const prevByVendor = new Map(prevSubs.map((s) => [s.vendor.toLowerCase(), s]));
    const currByVendor = new Map(currSubs.map((s) => [s.vendor.toLowerCase(), s]));

    const addedVendors = [];
    const removedVendors = [];
    const seatChanges = [];
    const priceChanges = [];

    for (const [key, currSub] of currByVendor.entries()) {
      if (!prevByVendor.has(key)) {
        addedVendors.push({ vendor: currSub.vendor, monthlyEquivalent: monthlyAmount(currSub), currency });
      } else {
        const prevSub = prevByVendor.get(key);
        if (prevSub.paidSeats !== currSub.paidSeats && prevSub.paidSeats !== null && currSub.paidSeats !== null) {
          seatChanges.push({
            vendor: currSub.vendor,
            previousSeats: prevSub.paidSeats,
            currentSeats: currSub.paidSeats,
            deltaSeats: currSub.paidSeats - prevSub.paidSeats
          });
        }
        const prevM = monthlyAmount(prevSub);
        const currM = monthlyAmount(currSub);
        if (prevM !== null && currM !== null && prevM !== currM) {
          priceChanges.push({
            vendor: currSub.vendor,
            previousMonthly: prevM,
            currentMonthly: currM,
            deltaMonthly: roundMoney(currM - prevM),
            currency
          });
        }
      }
    }

    for (const [key, prevSub] of prevByVendor.entries()) {
      if (!currByVendor.has(key)) {
        removedVendors.push({ vendor: prevSub.vendor, monthlyEquivalent: monthlyAmount(prevSub), currency });
      }
    }

    const prevMonthly = prev.totalsByCurrency[currency]?.monthlyEquivalent ?? 0;
    const currMonthly = curr.totalsByCurrency[currency]?.monthlyEquivalent ?? 0;

    diffsByCurrency[currency] = validateSpendDiff({
      currency,
      previousPeriod: prev.periodYYYYMM,
      currentPeriod: curr.periodYYYYMM,
      deltaAmount: roundMoney(currMonthly - prevMonthly),
      addedVendors,
      removedVendors,
      seatChanges,
      priceChanges
    });
  }

  return {
    organizationId: curr.organizationId,
    previousPeriod: prev.periodYYYYMM,
    currentPeriod: curr.periodYYYYMM,
    diffsByCurrency
  };
}

/**
 * Step 3 (Level 2 — pauses at awaiting_approval): Customer Reminder Draft.
 * Produces a concise check-in / renewal reminder draft. NEVER sends email.
 */
export function buildCustomerReminderDraft({ organizationId, periodYYYYMM, renewalResult, spendDiff }) {
  const alertLines = renewalResult.alerts.length > 0
    ? renewalResult.alerts.map((a) => `- ${a.vendor}: renewal ${a.renewalDate} (${a.riskBucket.replaceAll('_', ' ')}, ${a.daysUntilNotice} days until notice deadline)`)
    : ['- No new upcoming renewal alerts for this cycle.'];

  const diffLines = Object.values(spendDiff.diffsByCurrency).map(
    (d) => `- ${d.currency}: ${d.deltaAmount >= 0 ? '+' : ''}${d.currency} ${d.deltaAmount.toFixed(2)}/mo vs ${d.previousPeriod}`
  );

  const subject = `Monthly SaaS spend & renewal check-in (${periodYYYYMM}) — ${organizationId}`;
  const body = [
    `Hi ${organizationId} team,`,
    '',
    `Here is your ${periodYYYYMM} recurring StackPilot AI check-in (draft for owner review — no automated email sent):`,
    '',
    'Upcoming renewal notice windows:',
    ...alertLines,
    '',
    'Monthly spend change (by currency, never mixed):',
    ...(diffLines.length > 0 ? diffLines : ['- No priced currency changes recorded.']),
    '',
    'Reply with updated seat counts or redacted invoices ahead of next month if anything changed.',
    '',
    'Best,',
    'StackPilot AI'
  ].join('\n');

  return {
    organizationId,
    periodYYYYMM,
    subject,
    body,
    alertCount: renewalResult.alerts.length,
    sent: false,
    sendMode: 'draft-only-awaiting-owner-approval'
  };
}

/**
 * Step 4 (Level 1): Customer Success & Feedback Analyzer.
 * Groups sentiment counts and themes without inventing any metrics.
 */
export function analyzeCustomerFeedback(rawEntries = []) {
  const entries = rawEntries.map((e, i) => validateCustomerFeedbackEntry(e, i));
  const sentimentCounts = { positive: 0, neutral: 0, negative: 0 };
  const byTheme = new Map();

  for (const entry of entries) {
    sentimentCounts[entry.sentiment] += 1;
    const text = entry.objectionOrRequest.toLowerCase();
    let theme = 'general_request';
    if (/\b(price|cost|budget|fee|inr|usd|discount)\b/.test(text)) theme = 'pricing_and_value';
    else if (/\b(renewal|notice|cancel|contract|lock)\b/.test(text)) theme = 'renewal_workflow';
    else if (/\b(seat|license|unused|bundle|minimum)\b/.test(text)) theme = 'seat_optimization';
    else if (/\b(export|csv|pdf|report|format|dashboard)\b/.test(text)) theme = 'reporting_and_export';
    else if (/\b(privacy|security|login|invoice|redact)\b/.test(text)) theme = 'privacy_and_trust';

    if (!byTheme.has(theme)) byTheme.set(theme, { theme, count: 0, examples: [] });
    const bucket = byTheme.get(theme);
    bucket.count += 1;
    if (bucket.examples.length < 3) bucket.examples.push(entry.objectionOrRequest);
  }

  const themes = [...byTheme.values()].sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme));
  return {
    totalEntries: entries.length,
    sentimentCounts,
    themes
  };
}

/**
 * Step 5 (Level 1): Revenue Reconciliation.
 * Strictly separates cleared settled payments (with externalStatementRef & settlementDate)
 * from unpaid pilots, estimates, outbound clicks, and pending affiliate commissions.
 * Uses Phase 1's summarizeRevenueEvents() directly.
 */
export function reconcileRecurringRevenue({ revenueEvents = [], telemetryConnected = false } = {}) {
  assertNoCredentialsOrSecrets(revenueEvents, 'revenueEvents');
  const oneTimeClearedEvents = [];
  const recurringClearedEvents = [];
  const phase1Events = [];

  for (const ev of revenueEvents) {
    if (ev.stream === 'recurring_mrr' && ev.kind === 'cleared_payment') {
      recurringClearedEvents.push(ev);
    } else if (ev.stream === 'one_time_audit' && ev.kind === 'cleared_payment') {
      oneTimeClearedEvents.push(ev);
    }
    const { stream: _ignored, ...contractEvent } = ev;
    phase1Events.push(contractEvent);
  }

  const overall = summarizeRevenueEvents(phase1Events, { telemetryConnected });
  const recurringClearedSummary = summarizeRevenueEvents(
    recurringClearedEvents.map(({ stream: _s, ...rest }) => rest),
    { telemetryConnected }
  );
  const oneTimeClearedSummary = summarizeRevenueEvents(
    oneTimeClearedEvents.map(({ stream: _s, ...rest }) => rest),
    { telemetryConnected }
  );

  return {
    clearedMrrMinorByCurrency: recurringClearedSummary.clearedRevenueMinorByCurrency,
    clearedOneTimeMinorByCurrency: oneTimeClearedSummary.clearedRevenueMinorByCurrency,
    totalClearedMinorByCurrency: overall.clearedRevenueMinorByCurrency,
    unpaidEstimatesMinorByCurrency: overall.estimatedValueMinorByCurrency,
    pendingCommissionsMinorByCurrency: overall.pendingCommissionsMinorByCurrency,
    outboundClicks: overall.outboundClicks,
    telemetryStatus: overall.telemetryStatus
  };
}

function formatMinorMap(mapObj) {
  const entries = Object.entries(mapObj || {});
  if (entries.length === 0) return 'none (0 cleared)';
  return entries.map(([cur, minor]) => `${cur} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).join(' · ');
}

export function renderCeoBriefingMarkdown(briefing) {
  const lines = [
    `# CEO Recurring Service Briefing${briefing.synthetic ? ' (SYNTHETIC DEMO)' : ''}`,
    '',
    `**Organization:** ${briefing.organizationId}  `,
    `**Period:** ${briefing.periodYYYYMM}  `,
    `**As-of Date:** ${briefing.asOfDate}  `,
    `**Active Recurring Clients:** ${briefing.activeRecurringClients}`,
    '',
    '## Cleared Revenue Ledger (Never Mixing Currencies)',
    `- **Cleared Recurring MRR:** ${formatMinorMap(briefing.revenueLedger.clearedMrrMinorByCurrency)}`,
    `- **Cleared One-Time Audits:** ${formatMinorMap(briefing.revenueLedger.clearedOneTimeMinorByCurrency)}`,
    `- **Unpaid Estimates / Proposals (NOT counted as MRR):** ${formatMinorMap(briefing.revenueLedger.unpaidEstimatesMinorByCurrency)}`,
    `- **Pending Affiliate Commissions (NOT counted as MRR):** ${formatMinorMap(briefing.revenueLedger.pendingCommissionsMinorByCurrency)}`,
    `- **Outbound Clicks:** ${briefing.revenueLedger.outboundClicks ?? 'not_connected'}`,
    '',
    '## Open Renewal Alerts (Deduplicated)',
    '| Vendor | Renewal Date | Notice Window | Days Until Notice | Risk Bucket | Dedupe Key |',
    '| --- | --- | ---: | ---: | --- | --- |'
  ];

  if (briefing.openAlerts.length === 0) {
    lines.push('| none | — | — | — | — | — |');
  } else {
    for (const a of briefing.openAlerts) {
      lines.push(`| ${a.vendor} | ${a.renewalDate} | ${a.noticeWindowDays ?? 'unknown'} | ${a.daysUntilNotice} | ${a.riskBucket} | \`${a.dedupeKey}\` |`);
    }
  }

  lines.push('', '## Monthly Spend Diff (Per Currency)');
  const diffs = Object.values(briefing.spendDiffByCurrency || {});
  if (diffs.length === 0) {
    lines.push('- No currency deltas recorded.');
  } else {
    for (const d of diffs) {
      lines.push(`- **${d.currency}**: ${d.deltaAmount >= 0 ? '+' : ''}${d.currency} ${d.deltaAmount.toFixed(2)}/mo (${d.previousPeriod} → ${d.currentPeriod}) — added: ${d.addedVendors.length}, removed: ${d.removedVendors.length}, seat changes: ${d.seatChanges.length}, price changes: ${d.priceChanges.length}`);
    }
  }

  lines.push('', '## Top Customer Feedback Themes');
  if (briefing.topFeedbackThemes.length === 0) {
    lines.push('- No customer feedback entries recorded in this cycle.');
  } else {
    for (const t of briefing.topFeedbackThemes) {
      lines.push(`- **${t.theme}** (${t.count}): ${t.examples.join(' | ')}`);
    }
  }

  lines.push('', '## Verification Boundary', '- Only settled payments with externalStatementRef and settlementDate count as cleared MRR.', '- Unpaid proposals, outbound clicks, and pending affiliate commissions are tracked separately.', '- INR and USD are never summed together.');
  if (briefing.synthetic) {
    lines.push('- SYNTHETIC DEMO DATA: All client, spend, and payment figures above are fictional for dry-run verification.');
  }
  return lines.join('\n') + '\n';
}

/**
 * Step 6 (Level 1): Executive CEO Recurring Briefing.
 */
export function buildCeoRecurringBriefing({
  organizationId,
  periodYYYYMM,
  asOfDate,
  activeRecurringClients = 1,
  renewalResult,
  spendDiff,
  feedbackSummary,
  revenueLedger,
  synthetic = false
}) {
  const briefing = validateCeoRecurringBriefing({
    synthetic: Boolean(synthetic),
    organizationId,
    periodYYYYMM,
    asOfDate,
    activeRecurringClients,
    clearedMrrMinorByCurrency: revenueLedger.clearedMrrMinorByCurrency,
    pendingRenewals: renewalResult.alerts.map((a) => ({
      vendor: a.vendor,
      renewalDate: a.renewalDate,
      riskBucket: a.riskBucket
    })),
    openAlerts: renewalResult.alerts,
    suppressedDuplicateAlerts: renewalResult.suppressedDuplicateCount,
    spendDiffByCurrency: spendDiff.diffsByCurrency,
    topFeedbackThemes: feedbackSummary.themes,
    sentimentCounts: feedbackSummary.sentimentCounts,
    revenueLedger
  });
  return {
    briefing,
    markdown: renderCeoBriefingMarkdown(briefing)
  };
}

/**
 * Registers all 6 Phase 3 deterministic handlers into a runtime HandlerRegistry.
 */
export function registerRecurringServiceHandlers(handlerRegistry) {
  handlerRegistry.registerHandler(PHASE_3_ROLE_MAP.renewalMonitor, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => { validateMonthlySnapshot(inp.snapshot); return true; },
    validateOutput: (out) => Array.isArray(out.alerts) && typeof out.suppressedDuplicateCount === 'number',
    handler: ({ input }) => computeRenewalAlerts(input)
  });

  handlerRegistry.registerHandler(PHASE_3_ROLE_MAP.spendDiff, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => {
      validateMonthlySnapshot(inp.previousSnapshot);
      validateMonthlySnapshot(inp.currentSnapshot);
      return true;
    },
    validateOutput: (out) => Boolean(out.diffsByCurrency && typeof out.diffsByCurrency === 'object'),
    handler: ({ input }) => diffMonthlySnapshots(input)
  });

  handlerRegistry.registerHandler(PHASE_3_ROLE_MAP.customerReminderDraft, {
    autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
    mode: 'dry-run',
    validateInput: (inp) => Boolean(inp.organizationId && inp.renewalResult && inp.spendDiff),
    validateOutput: (out) => out.sent === false && typeof out.subject === 'string' && typeof out.body === 'string',
    handler: ({ input }) => buildCustomerReminderDraft(input)
  });

  handlerRegistry.registerHandler(PHASE_3_ROLE_MAP.feedbackAnalyzer, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Array.isArray(inp.feedbackEntries),
    validateOutput: (out) => typeof out.totalEntries === 'number' && Array.isArray(out.themes),
    handler: ({ input }) => analyzeCustomerFeedback(input.feedbackEntries)
  });

  handlerRegistry.registerHandler(PHASE_3_ROLE_MAP.revenueReconciliation, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Array.isArray(inp.revenueEvents),
    validateOutput: (out) => Boolean(out.clearedMrrMinorByCurrency && out.totalClearedMinorByCurrency),
    handler: ({ input }) => reconcileRecurringRevenue(input)
  });

  handlerRegistry.registerHandler(PHASE_3_ROLE_MAP.ceoBriefing, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Boolean(inp.organizationId && inp.renewalResult && inp.spendDiff && inp.revenueLedger),
    validateOutput: (out) => Boolean(out.briefing && typeof out.markdown === 'string' && out.markdown.length > 40),
    handler: ({ input }) => buildCeoRecurringBriefing(input)
  });

  return handlerRegistry;
}
