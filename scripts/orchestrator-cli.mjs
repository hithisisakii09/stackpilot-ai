#!/usr/bin/env node
/**
 * Internal zero-cost Orchestrator CLI (Phase 1B).
 * Strictly local dry-run handlers only — zero external API calls, zero emails,
 * zero YouTube uploads, zero production deploys, zero changes to the 41 static roles.
 *
 * Usage:
 *   node scripts/orchestrator-cli.mjs run-demo [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs run-agency-audit-demo [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs run-recurring-demo [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs run-bi-demo [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs score-prospect <file.json> [--json]
 *   node scripts/orchestrator-cli.mjs analyze-audit <subscriptions.json> [--json]
 *   node scripts/orchestrator-cli.mjs diff-snapshots <prev.json> <curr.json> [--json]
 *   node scripts/orchestrator-cli.mjs business-status --input <file.json> [--json]
 *   node scripts/orchestrator-cli.mjs status [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs approve <taskId> --by owner [--note "..."] [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs reject <taskId> --by owner [--note "..."] [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs pause <workflowId> [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs resume <workflowId> [--json] [--state <path>]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHandlerRegistry } from '../src/platform/orchestration/handler-registry.mjs';
import { createFileStore, DEFAULT_STATE_FILE } from '../src/platform/orchestration/file-store.mjs';
import { createOrchestrator } from '../src/platform/orchestration/orchestrator-runtime.mjs';
import { AUTONOMY_LEVELS } from '../src/platform/orchestration/workflow-contracts.mjs';
import {
  analyzeSubscriptions,
  buildAndVerifyAuditReport,
  crossReferenceCatalog,
  registerAgencyAuditHandlers,
  scoreAgencyProspect
} from '../src/platform/agency-audit/handlers.mjs';
import { enqueueAgencyAuditWorkflow } from '../src/platform/agency-audit/pipeline.mjs';
import {
  computeSnapshotTotalsByCurrency,
  diffMonthlySnapshots,
  registerRecurringServiceHandlers
} from '../src/platform/recurring-service/handlers.mjs';
import { enqueueRecurringCycleWorkflow } from '../src/platform/recurring-service/pipeline.mjs';
import {
  analyzeFunnel,
  analyzeMarketAndCompetitors,
  buildUnifiedBusinessReport,
  compareOperatingCostsToClearedRevenue,
  prioritizeTopNextActions,
  registerBusinessIntelligenceHandlers
} from '../src/platform/business-intelligence/handlers.mjs';
import { enqueueBusinessIntelligenceWorkflow } from '../src/platform/business-intelligence/pipeline.mjs';
import { loadPhase1PolicyStatus } from '../src/platform/orchestration/workflow-contracts.mjs';
import operatingPolicy from '../config/operating-policy.json' with { type: 'json' };
import affiliatePrograms from '../src/data/affiliate-programs.json' with { type: 'json' };

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] || 'status';
  const positional = [];
  const flags = { json: false, state: DEFAULT_STATE_FILE, by: '', note: '', input: '' };
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--json') flags.json = true;
    else if (token === '--state' && args[i + 1]) { flags.state = args[++i]; }
    else if (token === '--by' && args[i + 1]) { flags.by = args[++i]; }
    else if (token === '--note' && args[i + 1]) { flags.note = args[++i]; }
    else if (token === '--input' && args[i + 1]) { flags.input = args[++i]; }
    else positional.push(token);
  }
  return { command, positional, flags };
}

function buildDemoRegistry() {
  const handlerRegistry = createHandlerRegistry();

  handlerRegistry.registerHandler('pricing-intelligence-agent', {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (input) => Boolean(input && typeof input.target === 'string' && input.target.length > 0),
    validateOutput: (out) => Boolean(out && typeof out.summary === 'string' && Array.isArray(out.findings)),
    handler: ({ input, now }) => ({
      stage: 'analyze',
      target: input.target,
      summary: `Dry-run pricing & limit snapshot prepared for ${input.target}.`,
      findings: ['Per-seat vs flat-monthly pricing verified against local catalog only', 'No external network calls made'],
      generatedAt: now
    })
  });

  handlerRegistry.registerHandler('editorial-agent', {
    autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
    mode: 'dry-run',
    validateInput: (input) => Boolean(input && typeof input.reportTitle === 'string' && typeof input.recipient === 'string'),
    validateOutput: (out) => Boolean(out && out.delivered === false && typeof out.deliveryMode === 'string' && typeof out.artifactPath === 'string'),
    handler: ({ task, input, now }) => ({
      stage: 'report-delivery',
      reportTitle: input.reportTitle,
      recipient: input.recipient,
      delivered: false,
      deliveryMode: 'dry-run-local-artifact',
      artifactPath: task.outputRef,
      recordedAt: now
    })
  });

  handlerRegistry.registerHandler('documentation-agent', {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (input) => Boolean(input && typeof input.workflowId === 'string'),
    validateOutput: (out) => Boolean(out && typeof out.archived === 'boolean' && typeof out.note === 'string'),
    handler: ({ input, now }) => ({
      stage: 'archive',
      workflowId: input.workflowId,
      archived: true,
      note: 'Local dry-run audit log finalized.',
      recordedAt: now
    })
  });

  return handlerRegistry;
}

function buildAgencyAuditRegistry() {
  const handlerRegistry = createHandlerRegistry();
  registerAgencyAuditHandlers(handlerRegistry);
  return handlerRegistry;
}

function getSyntheticAgencyFixture() {
  return {
    prospect: {
      name: 'Kaveri Digital Works (SYNTHETIC DEMO)',
      category: 'Digital Marketing & SEO Agency',
      teamSize: 12,
      domain: 'kaveri-demo.example',
      region: 'India - Bengaluru',
      estimatedSaasTools: 5,
      contactChannel: 'email (demo only — never sent)'
    },
    subscriptions: [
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
        sourceEvidenceRef: 'synthetic-invoice-hs-2026-12.pdf',
        confidence: 'invoice_verified'
      },
      {
        vendor: 'Semrush',
        plan: 'Pro',
        billingCadence: 'annual',
        currency: 'USD',
        statedAmount: 1399,
        paidSeats: 3,
        occupiedSeats: 2,
        renewalDate: '2027-02-20',
        noticeWindowDays: 15,
        sourceEvidenceRef: 'synthetic-invoice-sr-2026-02.pdf',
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
        renewalDate: 'unknown',
        noticeWindowDays: null,
        sourceEvidenceRef: 'synthetic-card-summary-2026-12.csv',
        confidence: 'client_stated'
      },
      {
        vendor: 'Zoho Books',
        plan: 'Standard (India)',
        billingCadence: 'annual',
        currency: 'INR',
        statedAmount: 11988,
        paidSeats: 5,
        occupiedSeats: 5,
        renewalDate: '2027-03-15',
        noticeWindowDays: 30,
        sourceEvidenceRef: 'synthetic-gst-invoice-zb-2026.pdf',
        confidence: 'invoice_verified'
      },
      {
        vendor: 'Internal TimeTracker Co',
        plan: 'Team',
        billingCadence: 'unknown',
        currency: 'INR',
        statedAmount: 4500,
        paidSeats: 12,
        occupiedSeats: 7,
        renewalDate: 'unknown',
        noticeWindowDays: null,
        sourceEvidenceRef: 'synthetic-intake-form-row-5',
        confidence: 'client_stated'
      }
    ],
    asOfDate: '2027-01-01',
    offerTier: 'optimization_audit_4999'
  };
}

function buildRecurringServiceRegistry() {
  const handlerRegistry = createHandlerRegistry();
  registerRecurringServiceHandlers(handlerRegistry);
  return handlerRegistry;
}

function getSyntheticRecurringFixture() {
  const orgId = 'kaveri-digital-works-demo';
  const prevSubs = [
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
      sourceEvidenceRef: 'synthetic-inv-hs-2026-12.pdf',
      confidence: 'invoice_verified'
    },
    {
      vendor: 'Semrush',
      plan: 'Pro',
      billingCadence: 'annual',
      currency: 'USD',
      statedAmount: 1399,
      paidSeats: 3,
      occupiedSeats: 2,
      renewalDate: '2027-02-20',
      noticeWindowDays: 15,
      sourceEvidenceRef: 'synthetic-inv-sr-2026-02.pdf',
      confidence: 'invoice_verified'
    },
    {
      vendor: 'Zoho Books',
      plan: 'Standard (India)',
      billingCadence: 'annual',
      currency: 'INR',
      statedAmount: 11988,
      paidSeats: 5,
      occupiedSeats: 5,
      renewalDate: '2027-03-15',
      noticeWindowDays: 30,
      sourceEvidenceRef: 'synthetic-gst-zb-2026.pdf',
      confidence: 'invoice_verified'
    }
  ];
  const currSubs = [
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
      sourceEvidenceRef: 'synthetic-inv-hs-2027-01.pdf',
      confidence: 'invoice_verified'
    },
    {
      vendor: 'Semrush',
      plan: 'Pro',
      billingCadence: 'annual',
      currency: 'USD',
      statedAmount: 1399,
      paidSeats: 3,
      occupiedSeats: 3,
      renewalDate: '2027-02-20',
      noticeWindowDays: 15,
      sourceEvidenceRef: 'synthetic-inv-sr-2026-02.pdf',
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
      renewalDate: '2027-04-05',
      noticeWindowDays: 15,
      sourceEvidenceRef: 'synthetic-inv-ki-2027-01.pdf',
      confidence: 'invoice_verified'
    },
    {
      vendor: 'Zoho Books',
      plan: 'Standard (India)',
      billingCadence: 'annual',
      currency: 'INR',
      statedAmount: 14388,
      paidSeats: 6,
      occupiedSeats: 6,
      renewalDate: '2027-03-15',
      noticeWindowDays: 30,
      sourceEvidenceRef: 'synthetic-gst-zb-2027.pdf',
      confidence: 'invoice_verified'
    }
  ];
  return {
    organizationId: orgId,
    previousSnapshot: {
      organizationId: orgId,
      periodYYYYMM: '2026-12',
      asOfDate: '2026-12-01',
      subscriptions: prevSubs,
      totalsByCurrency: computeSnapshotTotalsByCurrency(prevSubs),
      evidenceRefs: ['synthetic-inv-hs-2026-12.pdf', 'synthetic-inv-sr-2026-02.pdf', 'synthetic-gst-zb-2026.pdf']
    },
    currentSnapshot: {
      organizationId: orgId,
      periodYYYYMM: '2027-01',
      asOfDate: '2027-01-01',
      subscriptions: currSubs,
      totalsByCurrency: computeSnapshotTotalsByCurrency(currSubs),
      evidenceRefs: ['synthetic-inv-hs-2027-01.pdf', 'synthetic-inv-sr-2026-02.pdf', 'synthetic-inv-ki-2027-01.pdf', 'synthetic-gst-zb-2027.pdf']
    },
    sentAlertKeys: [
      `${orgId}|hubspot|2027-01-25|within_30_days`
    ],
    feedbackEntries: [
      {
        organizationId: orgId,
        source: 'monthly_review',
        sentiment: 'positive',
        objectionOrRequest: 'Love the clean CSV export and renewal notice calendar.',
        recordedAt: '2027-01-01'
      },
      {
        organizationId: orgId,
        source: 'monthly_review',
        sentiment: 'neutral',
        objectionOrRequest: 'Need clearer warning on vendor minimum seat bundle rules before downgrading.',
        recordedAt: '2027-01-01'
      }
    ],
    revenueEvents: [
      { kind: 'cleared_payment', stream: 'one_time_audit', currency: 'INR', amountMinor: 499900, status: 'settled', externalStatementRef: 'synthetic-upi-2026-12-01', settlementDate: '2026-12-01' },
      { kind: 'cleared_payment', stream: 'recurring_mrr', currency: 'INR', amountMinor: 299900, status: 'settled', externalStatementRef: 'synthetic-upi-2027-01-01', settlementDate: '2027-01-01' },
      { kind: 'estimate', currency: 'INR', amountMinor: 499900 },
      { kind: 'pending_commission', currency: 'USD', amountMinor: 5000 },
      { kind: 'outbound_click', count: 14 }
    ]
  };
}

function buildBusinessIntelligenceRegistry() {
  const handlerRegistry = createHandlerRegistry();
  registerBusinessIntelligenceHandlers(handlerRegistry);
  return handlerRegistry;
}

function getSyntheticBiFixture() {
  return {
    organizationId: 'stackpilot-ai',
    asOfDate: '2027-01-01',
    marketSignals: [
      {
        source: 'public-vendor-docs',
        category: 'pricing',
        observation: 'Managed WordPress hosts increasingly enforce visit/bandwidth overage tiers.',
        evidenceRef: 'src/data/verified-vendor-facts.json',
        observedAt: '2026-12-20',
        confidence: 'high'
      }
    ],
    competitorBenchmarks: [
      {
        name: 'Legacy Comparison Blog',
        positioning: 'High-volume affiliate listicles',
        pricingModelOrNull: 'Affiliate commission',
        differentiator: 'Broad SEO reach, opaque ranking incentives',
        sourceUrl: 'https://example.com/benchmark-old',
        checkedAt: '2026-09-01'
      },
      {
        name: 'Enterprise Procurement SaaS',
        positioning: 'Mid-market contract management',
        pricingModelOrNull: 'Custom annual contract',
        differentiator: 'Requires ERP/SSO integration',
        sourceUrl: 'https://example.com/benchmark-fresh',
        checkedAt: '2026-12-15'
      }
    ],
    funnelSnapshot: {
      prospects: 20,
      contacted: 10,
      conversations: 4,
      offersPresented: 2,
      paidPilots: 1,
      recurringCustomers: 1,
      objections: [
        'Need clear proof of ROI before committing ₹4,999.',
        'Do not want to share vendor logins or passwords.'
      ]
    },
    costEntries: [
      { item: 'Cloudflare Workers Free', category: 'hosting', currency: 'INR', monthlyAmountMinor: 0, note: 'Strict ₹0 free tier' }
    ],
    revenueEvents: [
      { kind: 'cleared_payment', currency: 'INR', amountMinor: 299900, status: 'settled', externalStatementRef: 'synthetic-upi-2027-01', settlementDate: '2027-01-01' },
      { kind: 'estimate', currency: 'INR', amountMinor: 499900 },
      { kind: 'pending_commission', currency: 'USD', amountMinor: 5000 },
      { kind: 'outbound_click', count: 14 }
    ],
    blockedSources: [
      { vendorId: 'cloudways', url: 'https://www.cloudways.com/en/pricing.php' },
      { vendorId: 'semrush', url: 'https://www.semrush.com/kb/1409-user-management' }
    ],
    activeRecurringAlerts: [
      { vendor: 'Semrush', renewalDate: '2027-02-20', riskBucket: 'within_60_days' }
    ],
    pendingApprovalsCount: 1
  };
}

function resolveRegistryForState(store, command, targetId) {
  if (command === 'run-bi-demo' || (typeof targetId === 'string' && targetId.startsWith('phase4-'))) {
    return buildBusinessIntelligenceRegistry();
  }
  if (command === 'run-recurring-demo' || (typeof targetId === 'string' && targetId.startsWith('phase3-'))) {
    return buildRecurringServiceRegistry();
  }
  if (command === 'run-agency-audit-demo' || (typeof targetId === 'string' && targetId.startsWith('phase2-'))) {
    return buildAgencyAuditRegistry();
  }
  try {
    const raw = store.load();
    if (raw && Array.isArray(raw.tasks)) {
      if (raw.tasks.some((t) => String(t.workflowId || '').startsWith('phase4-'))) return buildBusinessIntelligenceRegistry();
      if (raw.tasks.some((t) => String(t.workflowId || '').startsWith('phase3-'))) return buildRecurringServiceRegistry();
      if (raw.tasks.some((t) => String(t.workflowId || '').startsWith('phase2-'))) return buildAgencyAuditRegistry();
    }
  } catch {
    // Fall through to default demo registry
  }
  return buildDemoRegistry();
}

function formatStatusText(status, statePath, extraLines = []) {
  const lines = [
    `StackPilot Orchestrator Status (state: ${statePath})`,
    '----------------------------------------------------------------',
    `Tasks: QUEUED=${status.countsByStatus.QUEUED} | RUNNING=${status.countsByStatus.RUNNING} | WAITING_FOR_APPROVAL=${status.countsByStatus.WAITING_FOR_APPROVAL} | COMPLETED=${status.countsByStatus.COMPLETED} | FAILED=${status.countsByStatus.FAILED} | CANCELLED=${status.countsByStatus.CANCELLED}`
  ];

  if (status.workflows.length > 0) {
    lines.push('', 'Workflows:');
    for (const wf of status.workflows) {
      lines.push(`  - ${wf.workflowId} [${wf.status}] (${wf.taskIds.length} steps)`);
    }
  }

  if (status.awaitingApproval.length > 0) {
    lines.push('', 'Awaiting owner approval:');
    for (const item of status.awaitingApproval) {
      lines.push(`  - ${item.taskId} (workflow: ${item.workflowId}, role: ${item.roleId})`);
      lines.push(`    Next: node scripts/orchestrator-cli.mjs approve ${item.taskId} --by owner`);
    }
  }

  if (status.failures.length > 0) {
    lines.push('', 'Failure / Denial queue:');
    for (const fail of status.failures) {
      lines.push(`  - ${fail.taskId} [${fail.code}] ${fail.message}`);
    }
  }

  const recent = status.auditLog.slice(-6);
  if (recent.length > 0) {
    lines.push('', 'Recent audit events:');
    for (const ev of recent) {
      lines.push(`  #${ev.seq} ${ev.eventType} (${ev.taskId || ev.workflowId || 'system'}) — ${ev.detail || ''}`);
    }
  }

  if (extraLines.length > 0) {
    lines.push('', ...extraLines);
  }
  return lines.join('\n');
}

function main() {
  const { command, positional, flags } = parseArgs(process.argv);

  if (command === 'score-prospect') {
    const filePath = positional[0];
    if (!filePath) throw new Error('Usage: score-prospect <file.json> [--json]');
    const raw = JSON.parse(readFileSync(resolve(filePath), 'utf8'));
    const scored = scoreAgencyProspect(raw);
    if (flags.json) {
      console.log(JSON.stringify({ command, ...scored }, null, 2));
      return;
    }
    console.log([
      `Prospect Score: ${scored.prospect.name}`,
      `  ICP Score: ${scored.score}/100 (${scored.tier})`,
      `  Recommended Offer: ${scored.recommendedOffer}`,
      `  Reasons: ${scored.reasons.join(', ')}`
    ].join('\n'));
    return;
  }

  if (command === 'analyze-audit') {
    const filePath = positional[0];
    if (!filePath) throw new Error('Usage: analyze-audit <subscriptions.json> [--json]');
    const raw = JSON.parse(readFileSync(resolve(filePath), 'utf8'));
    const subscriptions = Array.isArray(raw) ? raw : raw.subscriptions;
    const asOfDate = Array.isArray(raw) ? new Date().toISOString().slice(0, 10) : (raw.asOfDate || new Date().toISOString().slice(0, 10));
    const prospectName = Array.isArray(raw) ? 'Manual Pilot Client' : (raw.prospectName || 'Manual Pilot Client');
    const offerTier = Array.isArray(raw) ? 'spend_audit_2999' : (raw.offerTier || 'spend_audit_2999');
    const analysis = analyzeSubscriptions(subscriptions, { asOfDate });
    const alternativeChecks = crossReferenceCatalog(analysis.inventory);
    const { report, markdown } = buildAndVerifyAuditReport({
      prospectName,
      offerTier,
      analysis,
      alternativeChecks,
      synthetic: false
    });
    if (flags.json) {
      console.log(JSON.stringify({ command, report, markdown }, null, 2));
      return;
    }
    console.log(markdown);
    return;
  }

  if (command === 'diff-snapshots') {
    const prevPath = positional[0];
    const currPath = positional[1];
    if (!prevPath || !currPath) throw new Error('Usage: diff-snapshots <prev.json> <curr.json> [--json]');
    const previousSnapshot = JSON.parse(readFileSync(resolve(prevPath), 'utf8'));
    const currentSnapshot = JSON.parse(readFileSync(resolve(currPath), 'utf8'));
    const diff = diffMonthlySnapshots({ previousSnapshot, currentSnapshot });
    if (flags.json) {
      console.log(JSON.stringify({ command, diff }, null, 2));
      return;
    }
    const lines = [`Snapshot Diff: ${diff.organizationId} (${diff.previousPeriod} -> ${diff.currentPeriod})`];
    for (const d of Object.values(diff.diffsByCurrency)) {
      lines.push(`  - ${d.currency}: ${d.deltaAmount >= 0 ? '+' : ''}${d.currency} ${d.deltaAmount.toFixed(2)}/mo | added=${d.addedVendors.length} removed=${d.removedVendors.length} seatChanges=${d.seatChanges.length} priceChanges=${d.priceChanges.length}`);
    }
    console.log(lines.join('\n'));
    return;
  }

  if (command === 'business-status') {
    const filePath = flags.input || positional[0];
    if (!filePath) throw new Error('Usage: business-status --input <file.json> [--json]');
    const raw = JSON.parse(readFileSync(resolve(filePath), 'utf8'));
    const asOfDate = raw.asOfDate || new Date().toISOString().slice(0, 10);
    const organizationId = raw.organizationId || 'stackpilot-ai';
    const policyStatus = loadPhase1PolicyStatus(operatingPolicy, affiliatePrograms);
    const marketIntel = analyzeMarketAndCompetitors({
      marketSignals: raw.marketSignals || [],
      competitorBenchmarks: raw.competitorBenchmarks || [],
      asOfDate
    });
    const funnelHealth = analyzeFunnel({ funnelSnapshot: raw.funnelSnapshot });
    const revenueVsCosts = compareOperatingCostsToClearedRevenue({
      costEntries: raw.costEntries || [],
      revenueEvents: raw.revenueEvents || []
    });
    const topNextActions = prioritizeTopNextActions({
      funnelHealth,
      marketIntel,
      policyStatus,
      blockedSources: raw.blockedSources || [],
      activeRecurringAlerts: raw.activeRecurringAlerts || [],
      pendingApprovalsCount: raw.pendingApprovalsCount || 0
    });
    const { report, markdown } = buildUnifiedBusinessReport({
      organizationId,
      asOfDate,
      marketIntel,
      funnelHealth,
      revenueVsCosts,
      topNextActions,
      blockedSources: raw.blockedSources || [],
      activeRecurringAlerts: raw.activeRecurringAlerts || [],
      policyStatus,
      synthetic: Boolean(raw.synthetic)
    });
    if (flags.json) {
      console.log(JSON.stringify({ command, report, markdown }, null, 2));
      return;
    }
    console.log(markdown);
    return;
  }

  const store = createFileStore({ filePath: flags.state });
  const handlerRegistry = resolveRegistryForState(store, command, positional[0]);
  const orchestrator = createOrchestrator({ handlerRegistry, store });

  if (command === 'run-bi-demo') {
    const fixture = getSyntheticBiFixture();
    const workflowId = 'phase4-bi-demo';
    enqueueBusinessIntelligenceWorkflow({
      orchestrator,
      workflowId,
      organizationId: fixture.organizationId,
      marketSignals: fixture.marketSignals,
      competitorBenchmarks: fixture.competitorBenchmarks,
      funnelSnapshot: fixture.funnelSnapshot,
      costEntries: fixture.costEntries,
      revenueEvents: fixture.revenueEvents,
      blockedSources: fixture.blockedSources,
      activeRecurringAlerts: fixture.activeRecurringAlerts,
      pendingApprovalsCount: fixture.pendingApprovalsCount,
      policy: operatingPolicy,
      affiliatePrograms,
      asOfDate: fixture.asOfDate,
      synthetic: true
    });
    const run = orchestrator.runUntilBlocked();
    if (flags.json) {
      console.log(JSON.stringify({ command, synthetic: true, workflowId, processedCount: run.processed.length, status: run.status }, null, 2));
      return;
    }
    const extra = run.status.awaitingApproval.length > 0
      ? [`Phase 4 synthetic BI demo paused at Level 2 executive packet gate. Run: node scripts/orchestrator-cli.mjs approve ${run.status.awaitingApproval[0].taskId} --by owner --state ${store.getFilePath()}`]
      : [];
    console.log(formatStatusText(run.status, store.getFilePath(), extra));
    return;
  }

  if (command === 'run-recurring-demo') {
    const fixture = getSyntheticRecurringFixture();
    const workflowId = 'phase3-recurring-demo';
    const enqueued = enqueueRecurringCycleWorkflow({
      orchestrator,
      workflowId,
      organizationId: fixture.organizationId,
      previousSnapshot: fixture.previousSnapshot,
      currentSnapshot: fixture.currentSnapshot,
      revenueEvents: fixture.revenueEvents,
      feedbackEntries: fixture.feedbackEntries,
      sentAlertKeys: fixture.sentAlertKeys,
      asOfDate: '2027-01-01',
      activeRecurringClients: 1,
      synthetic: true
    });
    const run = orchestrator.runUntilBlocked();
    if (flags.json) {
      console.log(JSON.stringify({
        command,
        synthetic: true,
        workflowId,
        suppressedDuplicateAlerts: enqueued.renewalResult.suppressedDuplicateCount,
        openAlerts: enqueued.renewalResult.alerts.length,
        processedCount: run.processed.length,
        status: run.status
      }, null, 2));
      return;
    }
    const extra = [
      `Alert dedupe: ${enqueued.renewalResult.suppressedDuplicateCount} duplicate suppressed, ${enqueued.renewalResult.alerts.length} new open alert(s).`,
      ...(run.status.awaitingApproval.length > 0
        ? [`Phase 3 synthetic demo paused at Level 2 reminder draft gate. Run: node scripts/orchestrator-cli.mjs approve ${run.status.awaitingApproval[0].taskId} --by owner --state ${store.getFilePath()}`]
        : [])
    ];
    console.log(formatStatusText(run.status, store.getFilePath(), extra));
    return;
  }

  if (command === 'run-agency-audit-demo') {
    const fixture = getSyntheticAgencyFixture();
    const workflowId = 'phase2-agency-audit-demo';
    const enqueued = enqueueAgencyAuditWorkflow({
      orchestrator,
      workflowId,
      organizationId: 'stackpilot-ai',
      prospect: fixture.prospect,
      subscriptions: fixture.subscriptions,
      offerTier: fixture.offerTier,
      asOfDate: fixture.asOfDate,
      synthetic: true
    });
    const run = orchestrator.runUntilBlocked();
    if (flags.json) {
      console.log(JSON.stringify({ command, synthetic: true, workflowId, processedCount: run.processed.length, status: run.status }, null, 2));
      return;
    }
    const extra = run.status.awaitingApproval.length > 0
      ? [`Phase 2 synthetic demo paused at Level 2 gate. Run: node scripts/orchestrator-cli.mjs approve ${run.status.awaitingApproval[0].taskId} --by owner --state ${store.getFilePath()}`]
      : [];
    console.log(formatStatusText(run.status, store.getFilePath(), extra));
    return;
  }

  if (command === 'run-demo') {
    const workflowId = 'agency-audit-demo';
    const enqueued = orchestrator.enqueueWorkflow({
      workflowId,
      organizationId: 'stackpilot-ai',
      steps: [
        {
          taskId: 'agency-audit-step-1-analyze',
          roleId: 'pricing-intelligence-agent',
          autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
          input: { target: 'HubSpot vs Pipedrive' }
        },
        {
          taskId: 'agency-audit-step-2-deliver',
          roleId: 'editorial-agent',
          autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
          input: { reportTitle: 'Agency Stack Cost Audit (Dry Run)', recipient: 'owner@stackpilotai.app' }
        },
        {
          taskId: 'agency-audit-step-3-archive',
          roleId: 'documentation-agent',
          autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
          input: { workflowId }
        }
      ]
    });
    const run = orchestrator.runUntilBlocked();
    if (flags.json) {
      console.log(JSON.stringify({ command, enqueued, processedCount: run.processed.length, status: run.status }, null, 2));
      return;
    }
    const extra = run.status.awaitingApproval.length > 0
      ? [`Demo paused at Level 2 approval gate. Run: node scripts/orchestrator-cli.mjs approve ${run.status.awaitingApproval[0].taskId} --by owner`]
      : [];
    console.log(formatStatusText(run.status, store.getFilePath(), extra));
    return;
  }

  if (command === 'status') {
    const status = orchestrator.getStatus();
    if (flags.json) {
      console.log(JSON.stringify({ command, stateFile: store.getFilePath(), status }, null, 2));
      return;
    }
    console.log(formatStatusText(status, store.getFilePath()));
    return;
  }

  if (command === 'approve') {
    const taskId = positional[0];
    if (!taskId) throw new Error('Usage: approve <taskId> --by owner [--note "..."]');
    if (!flags.by) throw new Error('Missing required --by owner flag');
    const approval = orchestrator.approveTask({
      taskId,
      decidedBy: flags.by,
      note: flags.note || 'Approved via orchestrator CLI'
    });
    const run = orchestrator.runUntilBlocked();
    const exportedFiles = [];
    if (taskId.endsWith('-7-delivery')) {
      const saved = store.load();
      const deliveryTask = saved?.tasks?.find((t) => t.taskId === taskId);
      const deliveryInput = saved?.inputs?.[taskId];
      if (deliveryTask && deliveryTask.status === 'COMPLETED' && deliveryInput?.report && deliveryInput?.markdown) {
        const mdPath = resolve(deliveryTask.outputRef || `artifacts/tmp/${deliveryTask.workflowId}-report.md`);
        const jsonPath = mdPath.replace(/\.md$/i, '.json');
        mkdirSync(dirname(mdPath), { recursive: true });
        writeFileSync(mdPath, deliveryInput.markdown, 'utf8');
        writeFileSync(jsonPath, JSON.stringify(deliveryInput.report, null, 2), 'utf8');
        exportedFiles.push(mdPath, jsonPath);
      }
    }
    if (taskId.endsWith('-3-reminder-draft')) {
      const saved = store.load();
      const briefingTask = saved?.tasks?.find((t) => t.taskId.endsWith('-6-ceo-briefing'));
      const briefingOutput = briefingTask ? saved?.outputs?.[briefingTask.taskId] : null;
      if (briefingTask && briefingTask.status === 'COMPLETED' && briefingOutput?.briefing && briefingOutput?.markdown) {
        const mdPath = resolve(briefingTask.outputRef || `artifacts/tmp/${briefingTask.workflowId}-briefing.md`);
        const jsonPath = mdPath.replace(/\.md$/i, '.json');
        mkdirSync(dirname(mdPath), { recursive: true });
        writeFileSync(mdPath, briefingOutput.markdown, 'utf8');
        writeFileSync(jsonPath, JSON.stringify(briefingOutput.briefing, null, 2), 'utf8');
        exportedFiles.push(mdPath, jsonPath);
      }
    }
    if (taskId.endsWith('-5-executive-packet')) {
      const saved = store.load();
      const packetTask = saved?.tasks?.find((t) => t.taskId === taskId);
      const packetOutput = saved?.outputs?.[taskId];
      if (packetTask && packetTask.status === 'COMPLETED' && packetOutput?.report && packetOutput?.markdown) {
        const mdPath = resolve(packetTask.outputRef || `artifacts/tmp/${packetTask.workflowId}-report.md`);
        const jsonPath = mdPath.replace(/\.md$/i, '.json');
        mkdirSync(dirname(mdPath), { recursive: true });
        writeFileSync(mdPath, packetOutput.markdown, 'utf8');
        writeFileSync(jsonPath, JSON.stringify(packetOutput.report, null, 2), 'utf8');
        exportedFiles.push(mdPath, jsonPath);
      }
    }
    if (flags.json) {
      console.log(JSON.stringify({ command, approval, processedCount: run.processed.length, exportedFiles, status: run.status }, null, 2));
      return;
    }
    const extra = [`Approved ${taskId} and resumed workflow.`];
    if (exportedFiles.length > 0) {
      extra.push(`Exported verified report:\n  - ${exportedFiles.join('\n  - ')}`);
    }
    console.log(formatStatusText(run.status, store.getFilePath(), extra));
    return;
  }

  if (command === 'reject') {
    const taskId = positional[0];
    if (!taskId) throw new Error('Usage: reject <taskId> --by owner [--note "..."]');
    if (!flags.by) throw new Error('Missing required --by owner flag');
    const rejection = orchestrator.rejectTask({
      taskId,
      decidedBy: flags.by,
      note: flags.note || 'Rejected via orchestrator CLI'
    });
    const status = orchestrator.getStatus();
    if (flags.json) {
      console.log(JSON.stringify({ command, rejection, status }, null, 2));
      return;
    }
    console.log(formatStatusText(status, store.getFilePath(), [`Rejected and cancelled ${taskId}.`]));
    return;
  }

  if (command === 'pause') {
    const workflowId = positional[0];
    if (!workflowId) throw new Error('Usage: pause <workflowId>');
    const wf = orchestrator.pauseWorkflow(workflowId);
    const status = orchestrator.getStatus();
    console.log(flags.json ? JSON.stringify({ command, workflow: wf, status }, null, 2) : formatStatusText(status, store.getFilePath(), [`Paused workflow ${workflowId}.`]));
    return;
  }

  if (command === 'resume') {
    const workflowId = positional[0];
    if (!workflowId) throw new Error('Usage: resume <workflowId>');
    const wf = orchestrator.resumeWorkflow(workflowId);
    const run = orchestrator.runUntilBlocked();
    console.log(flags.json ? JSON.stringify({ command, workflow: wf, status: run.status }, null, 2) : formatStatusText(run.status, store.getFilePath(), [`Resumed workflow ${workflowId}.`]));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

try {
  main();
} catch (err) {
  console.error(`[orchestrator-cli] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
