/**
 * Phase 2 — Deterministic, zero-cost Agency Audit runtime handlers.
 * Registered exclusively via src/platform/orchestration/handler-registry.mjs
 * using exact verified role IDs from src/platform/agents/roles.mjs.
 * All 41 static roles remain enabled: false / status: 'disabled-no-handler'.
 */
import legacyProducts from '../../data/products.json' with { type: 'json' };
import extendedCatalog from '../../data/extended-catalog.json' with { type: 'json' };
import { getProductCheckedAtFromFingerprints } from '../../lib/verified-vendor-facts.mjs';
import { AUTONOMY_LEVELS } from '../orchestration/workflow-contracts.mjs';
import {
  OFFER_TIERS,
  assertNoCredentialsOrSecrets,
  roundMoney,
  validateAgencyProspect,
  validateAuditFinding,
  validateAuditReport,
  validateSubscriptionRecord
} from './schemas.mjs';

export const PHASE_2_ROLE_MAP = Object.freeze({
  leadQualification: 'market-research-agent',
  outreachDraft: 'partnership-preparation-agent',
  intakeValidator: 'customer-requirement-analysis-agent',
  spendAnalyzer: 'pricing-intelligence-agent',
  alternativeCheck: 'product-comparison-agent',
  reportQaGate: 'qa-agent',
  reportDelivery: 'editorial-agent'
});

const AGENCY_CATEGORY_RE = /\b(digital|seo|web|dev|software|marketing|design|creative|agency|growth|content)\b/i;

export function scoreAgencyProspect(rawProspect) {
  const prospect = validateAgencyProspect(rawProspect);
  const reasons = [];
  let score = 0;

  if (AGENCY_CATEGORY_RE.test(prospect.category)) {
    score += 30;
    reasons.push('icp_category_match');
  } else {
    reasons.push('icp_category_unclear');
  }

  if (prospect.teamSize >= 5 && prospect.teamSize <= 30) {
    score += 30;
    reasons.push('icp_team_size_5_to_30');
  } else if (prospect.teamSize >= 3 && prospect.teamSize <= 50) {
    score += 15;
    reasons.push('icp_team_size_adjacent');
  } else {
    reasons.push('icp_team_size_outside_target');
  }

  if (prospect.estimatedSaasTools !== null && prospect.estimatedSaasTools >= 4) {
    score += 20;
    reasons.push('multi_saas_stack');
  } else if (prospect.estimatedSaasTools !== null && prospect.estimatedSaasTools >= 2) {
    score += 10;
    reasons.push('small_saas_stack');
  } else {
    reasons.push('saas_count_unknown_or_low');
  }

  if (/india|in\b|smb|bengaluru|bangalore|mumbai|delhi|pune|hyderabad|chennai|noida|gurgaon/i.test(prospect.region)) {
    score += 20;
    reasons.push('india_smb_fit');
  } else if (prospect.region !== 'unknown') {
    score += 10;
    reasons.push('global_smb_fit');
  } else {
    reasons.push('region_unknown');
  }

  const tier = score >= 75 ? 'qualified_high' : score >= 50 ? 'qualified_medium' : 'nurture_or_skip';
  return {
    prospect: {
      ...prospect,
      icpScoreBreakdown: { score, tier, reasons }
    },
    score,
    tier,
    reasons,
    recommendedOffer: prospect.teamSize >= 12 ? 'optimization_audit_4999' : 'spend_audit_2999'
  };
}

export function buildOutreachDraft({ prospect, offerTier = 'spend_audit_2999' }) {
  const validatedProspect = validateAgencyProspect(prospect);
  const offer = OFFER_TIERS[offerTier] || OFFER_TIERS.spend_audit_2999;
  const subject = `Quick SaaS spend check for ${validatedProspect.name} (redacted invoices only, zero logins)`;
  const body = [
    `Hi ${validatedProspect.name} team,`,
    '',
    `I run StackPilot AI — independent B2B SaaS pricing and TCO research. We're running a fixed-fee ${offer.label} (₹${offer.priceINR.toLocaleString('en-US')}) for ${validatedProspect.teamSize}-person agencies.`,
    '',
    'How it works (zero risk, zero logins):',
    '- You share redacted invoices or a simple tool/seat list (no passwords, cards, or logins ever requested).',
    '- We separate verified invoice facts from public vendor-doc snapshots and highlight unused seats, overlap, and upcoming 30/60/90-day renewal notice windows.',
    '- You get a concise Markdown + JSON report you can use immediately before your next renewal.',
    '',
    'Reply if you want a sample redacted template.',
    '',
    'Best,',
    'StackPilot AI'
  ].join('\n');

  return {
    offerTier: offer.id,
    priceINR: offer.priceINR,
    recipientChannel: validatedProspect.contactChannel,
    subject,
    body,
    sent: false,
    sendMode: 'draft-only-awaiting-owner-approval'
  };
}

function normalizeVendorKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildCatalogIndex() {
  const items = [];
  for (const p of legacyProducts) {
    let checkedAt = 'unknown';
    try {
      checkedAt = getProductCheckedAtFromFingerprints(p.id);
    } catch {
      checkedAt = 'unknown';
    }
    items.push({
      id: p.id,
      name: p.name,
      category: p.category,
      startingPriceUsdPerSeat: typeof p.startingPriceUsdPerSeat === 'number' ? p.startingPriceUsdPerSeat : null,
      billingModel: p.billingModel || 'unknown',
      checkedAt,
      profileUrl: `/software/${p.id}/`
    });
  }
  const extDate = typeof extendedCatalog.checkedAt === 'string' ? extendedCatalog.checkedAt : 'unknown';
  for (const p of extendedCatalog.products || []) {
    items.push({
      id: p.id,
      name: p.name,
      category: p.category,
      startingPriceUsdPerSeat: typeof p.startingPriceUsdPerSeat === 'number' ? p.startingPriceUsdPerSeat : null,
      billingModel: p.billingModel || 'unknown',
      checkedAt: extDate,
      profileUrl: `/software/${p.id}/`
    });
  }
  return items;
}

export function analyzeSubscriptions(rawRecords, { asOfDate }) {
  const records = rawRecords.map((r, i) => validateSubscriptionRecord(r, i));
  const asOfMs = Date.parse(`${asOfDate}T00:00:00.000Z`);
  if (Number.isNaN(asOfMs)) throw new Error(`Invalid asOfDate: ${asOfDate}`);

  const totalsByCurrency = {};
  const renewalCalendar = [];
  const findings = [];
  const inventory = [];
  const unknownCadenceCount = records.filter((r) => r.billingCadence === 'unknown').length;

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const monthlyEquivalent = rec.statedAmount === null || rec.billingCadence === 'unknown'
      ? null
      : (rec.billingCadence === 'annual' ? roundMoney(rec.statedAmount / 12) : rec.statedAmount);
    const annualizedAmount = rec.statedAmount === null || rec.billingCadence === 'unknown'
      ? null
      : (rec.billingCadence === 'annual' ? rec.statedAmount : roundMoney(rec.statedAmount * 12));

    const utilizationPct = (rec.paidSeats && rec.paidSeats > 0 && rec.occupiedSeats !== null)
      ? Math.round((rec.occupiedSeats / rec.paidSeats) * 100)
      : null;

    inventory.push({
      ...rec,
      monthlyEquivalent,
      annualizedAmount,
      utilizationPct
    });

    if (annualizedAmount !== null && rec.currency !== 'UNKNOWN') {
      if (!totalsByCurrency[rec.currency]) {
        totalsByCurrency[rec.currency] = { monthlyEquivalent: 0, annualizedTotal: 0, subscriptionCount: 0 };
      }
      totalsByCurrency[rec.currency].monthlyEquivalent = roundMoney(
        totalsByCurrency[rec.currency].monthlyEquivalent + monthlyEquivalent
      );
      totalsByCurrency[rec.currency].annualizedTotal = roundMoney(
        totalsByCurrency[rec.currency].annualizedTotal + annualizedAmount
      );
      totalsByCurrency[rec.currency].subscriptionCount += 1;
    }

    if (rec.paidSeats !== null && rec.occupiedSeats !== null && rec.paidSeats > rec.occupiedSeats) {
      const unused = rec.paidSeats - rec.occupiedSeats;
      const estSavings = annualizedAmount !== null && rec.paidSeats > 0
        ? roundMoney((annualizedAmount / rec.paidSeats) * unused)
        : null;
      findings.push(validateAuditFinding({
        category: 'unused_seats',
        title: `${rec.vendor}: ${unused} unused paid ${unused === 1 ? 'seat' : 'seats'} (${rec.occupiedSeats}/${rec.paidSeats} occupied)`,
        vendor: rec.vendor,
        evidenceRef: rec.sourceEvidenceRef,
        assumptionNote: estSavings !== null
          ? 'Pro-rata estimate assuming vendor allows downgrading seats at renewal without breaking bundle minimums.'
          : 'Seat utilization gap identified; savings unknown because billing cadence or amount is missing.',
        estimatedAnnualSavingsOrNull: estSavings,
        currency: rec.currency,
        priority: unused >= 3 ? 'high' : 'medium'
      }));
    }

    if (rec.renewalDate !== 'unknown') {
      const renewMs = Date.parse(`${rec.renewalDate}T00:00:00.000Z`);
      const daysUntilRenewal = Math.ceil((renewMs - asOfMs) / (24 * 60 * 60 * 1000));
      const noticeDays = rec.noticeWindowDays ?? 0;
      const daysUntilNoticeDeadline = daysUntilRenewal - noticeDays;
      const riskWindow = daysUntilNoticeDeadline <= 30
        ? 'within_30_days'
        : daysUntilNoticeDeadline <= 60
          ? 'within_60_days'
          : daysUntilNoticeDeadline <= 90
            ? 'within_90_days'
            : 'beyond_90_days';

      renewalCalendar.push({
        vendor: rec.vendor,
        renewalDate: rec.renewalDate,
        noticeWindowDays: rec.noticeWindowDays,
        daysUntilRenewal,
        daysUntilNoticeDeadline,
        riskWindow,
        sourceEvidenceRef: rec.sourceEvidenceRef
      });

      if (riskWindow !== 'beyond_90_days' && daysUntilRenewal >= 0) {
        findings.push(validateAuditFinding({
          category: 'renewal_risk',
          title: `${rec.vendor}: renewal notice deadline approaching (${riskWindow.replaceAll('_', ' ')})`,
          vendor: rec.vendor,
          evidenceRef: rec.sourceEvidenceRef,
          assumptionNote: rec.noticeWindowDays !== null
            ? `Based on client-stated renewal ${rec.renewalDate} and ${rec.noticeWindowDays}-day notice window.`
            : `Based on client-stated renewal ${rec.renewalDate}; notice window unknown — verify contract clause.`,
          estimatedAnnualSavingsOrNull: null,
          currency: rec.currency,
          priority: riskWindow === 'within_30_days' ? 'high' : 'medium'
        }));
      }
    } else {
      findings.push(validateAuditFinding({
        category: 'unknown',
        title: `${rec.vendor}: renewal date unknown`,
        vendor: rec.vendor,
        evidenceRef: rec.sourceEvidenceRef,
        assumptionNote: 'No renewal date supplied on invoice/intake; confirm contract end date and auto-renewal notice clause.',
        estimatedAnnualSavingsOrNull: null,
        currency: rec.currency,
        priority: 'low'
      }));
    }
  }

  renewalCalendar.sort((a, b) => a.renewalDate.localeCompare(b.renewalDate));
  return {
    asOfDate,
    inventory,
    totalsByCurrency,
    unknownCadenceCount,
    renewalCalendar,
    findings
  };
}

export function crossReferenceCatalog(inventory) {
  const catalog = buildCatalogIndex();
  const byNormName = new Map(catalog.map((item) => [normalizeVendorKey(item.name), item]));
  const byId = new Map(catalog.map((item) => [normalizeVendorKey(item.id), item]));

  const checks = [];
  for (const item of inventory) {
    const key = normalizeVendorKey(item.vendor);
    const match = byNormName.get(key) || byId.get(key) || null;
    if (match) {
      checks.push({
        vendor: item.vendor,
        cataloged: true,
        catalogId: match.id,
        catalogCategory: match.category,
        startingPriceUsdPerSeat: match.startingPriceUsdPerSeat,
        billingModel: match.billingModel,
        checkedAt: match.checkedAt,
        profileUrl: match.profileUrl,
        caveat: 'Catalog starting price is a public vendor-doc snapshot, not a client-specific quote or guaranteed renewal price.'
      });
    } else {
      checks.push({
        vendor: item.vendor,
        cataloged: false,
        catalogId: null,
        catalogCategory: null,
        startingPriceUsdPerSeat: null,
        billingModel: 'unknown',
        checkedAt: 'unknown',
        profileUrl: null,
        caveat: 'Vendor is not in StackPilot AI catalog — verify pricing and exit/export terms directly on the official vendor site.'
      });
    }
  }
  return checks;
}

export function renderAuditReportMarkdown(report) {
  const lines = [
    `# Agency Software Spend Audit Report${report.synthetic ? ' (SYNTHETIC DEMO)' : ''}`,
    '',
    `**Client / Prospect:** ${report.prospectName}  `,
    `**Offer Tier:** ${report.offerLabel} (₹${report.offerPriceINR.toLocaleString('en-US')})  `,
    `**As-of Date:** ${report.asOfDate}  `,
    `**QA Gate Passed:** ${report.qaPassed ? 'YES' : 'NO'}`,
    '',
    '## Executive Summary',
    report.executiveSummary,
    '',
    '## Annualized Spend Totals by Currency (Never Mixed)',
    '| Currency | Subscriptions | Monthly Equivalent | Annualized Total |',
    '| --- | ---: | ---: | ---: |'
  ];

  for (const [cur, t] of Object.entries(report.totalsByCurrency)) {
    lines.push(`| ${cur} | ${t.subscriptionCount} | ${cur} ${t.monthlyEquivalent.toLocaleString('en-US', { minimumFractionDigits: 2 })} | ${cur} ${t.annualizedTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} |`);
  }
  if (Object.keys(report.totalsByCurrency).length === 0) {
    lines.push('| unknown | 0 | unknown | unknown |');
  }

  lines.push('', '## Subscription Inventory', '| Vendor | Plan | Cadence | Currency | Stated Amount | Seats (Occ/Paid) | Renewal | Evidence |', '| --- | --- | --- | --- | ---: | --- | --- | --- |');
  for (const row of report.inventory) {
    const seats = `${row.occupiedSeats ?? 'unknown'}/${row.paidSeats ?? 'unknown'}`;
    const amt = row.statedAmount === null ? 'unknown' : `${row.statedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
    lines.push(`| ${row.vendor} | ${row.plan} | ${row.billingCadence} | ${row.currency} | ${amt} | ${seats} | ${row.renewalDate} | \`${row.sourceEvidenceRef}\` |`);
  }

  lines.push('', '## Renewal Calendar & Notice Windows', '| Vendor | Renewal Date | Notice (days) | Days Until Notice | Risk Window | Evidence |', '| --- | --- | ---: | ---: | --- | --- |');
  for (const r of report.renewalCalendar) {
    lines.push(`| ${r.vendor} | ${r.renewalDate} | ${r.noticeWindowDays ?? 'unknown'} | ${r.daysUntilNoticeDeadline} | ${r.riskWindow} | \`${r.sourceEvidenceRef}\` |`);
  }

  lines.push('', '## Catalog Alternative & Pricing Checks');
  for (const c of report.alternativeChecks || []) {
    if (c.cataloged) {
      lines.push(`- **${c.vendor}** — cataloged (${c.profileUrl}), checkedAt \`${c.checkedAt}\`, public starting tier: ${c.startingPriceUsdPerSeat !== null ? `$${c.startingPriceUsdPerSeat} (${c.billingModel})` : 'unknown'}. *${c.caveat}*`);
    } else {
      lines.push(`- **${c.vendor}** — not cataloged. *${c.caveat}*`);
    }
  }

  lines.push('', '## Top Actions & Findings');
  for (const f of report.topActions) {
    const savingsText = f.estimatedAnnualSavingsOrNull !== null
      ? ` (est. ${f.currency} ${f.estimatedAnnualSavingsOrNull.toLocaleString('en-US', { minimumFractionDigits: 2 })}/yr — ${f.assumptionNote})`
      : ` (${f.assumptionNote})`;
    lines.push(`- **[${f.priority.toUpperCase()} / ${f.category}]** ${f.title}${savingsText} — evidence: \`${f.evidenceRef}\``);
  }

  lines.push('', '## Limitations & Verification Boundary');
  for (const lim of report.limitations) {
    lines.push(`- ${lim}`);
  }
  return lines.join('\n') + '\n';
}

export function buildAndVerifyAuditReport({
  prospectName,
  offerTier = 'spend_audit_2999',
  analysis,
  alternativeChecks,
  synthetic = false
}) {
  const offer = OFFER_TIERS[offerTier] || OFFER_TIERS.spend_audit_2999;

  // QA verification: independently recompute totals by currency and fail closed on mismatch
  const recomputed = {};
  for (const row of analysis.inventory) {
    if (row.annualizedAmount !== null && row.currency !== 'UNKNOWN') {
      if (!recomputed[row.currency]) {
        recomputed[row.currency] = { monthlyEquivalent: 0, annualizedTotal: 0, subscriptionCount: 0 };
      }
      recomputed[row.currency].monthlyEquivalent = roundMoney(recomputed[row.currency].monthlyEquivalent + row.monthlyEquivalent);
      recomputed[row.currency].annualizedTotal = roundMoney(recomputed[row.currency].annualizedTotal + row.annualizedAmount);
      recomputed[row.currency].subscriptionCount += 1;
    }
  }

  const currenciesReported = Object.keys(analysis.totalsByCurrency).sort();
  const currenciesRecomputed = Object.keys(recomputed).sort();
  if (JSON.stringify(currenciesReported) !== JSON.stringify(currenciesRecomputed)) {
    throw new Error('QA gate failed: currency keys mismatch between analyzer output and recomputed totals');
  }
  for (const cur of currenciesReported) {
    const a = analysis.totalsByCurrency[cur];
    const b = recomputed[cur];
    if (a.monthlyEquivalent !== b.monthlyEquivalent || a.annualizedTotal !== b.annualizedTotal || a.subscriptionCount !== b.subscriptionCount) {
      throw new Error(`QA gate failed: math mismatch for currency ${cur}`);
    }
  }

  // QA verification: every finding with savings must carry a concrete evidenceRef
  const verifiedFindings = analysis.findings.map((f, i) => validateAuditFinding(f, i));
  for (const c of alternativeChecks) {
    if (c.cataloged && (!c.checkedAt || c.checkedAt === 'unknown')) {
      throw new Error(`QA gate failed: cataloged vendor ${c.vendor} missing checkedAt date`);
    }
  }

  const currencySummary = currenciesReported.length
    ? currenciesReported.map((cur) => `${cur} ${analysis.totalsByCurrency[cur].annualizedTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}/yr (${analysis.totalsByCurrency[cur].subscriptionCount} tools)`).join(' · ')
    : 'No priced subscriptions with known billing cadence';

  const report = {
    synthetic: Boolean(synthetic),
    prospectName,
    offerTier: offer.id,
    offerLabel: offer.label,
    offerPriceINR: offer.priceINR,
    asOfDate: analysis.asOfDate,
    executiveSummary: `${prospectName}: ${analysis.inventory.length} subscriptions reviewed as of ${analysis.asOfDate}. Annualized spend (kept strictly separate by currency): ${currencySummary}. ${verifiedFindings.filter((f) => f.category === 'unused_seats').length} unused-seat finding(s) and ${analysis.renewalCalendar.filter((r) => r.riskWindow !== 'beyond_90_days').length} upcoming renewal notice window(s) flagged.`,
    inventory: analysis.inventory,
    totalsByCurrency: analysis.totalsByCurrency,
    renewalCalendar: analysis.renewalCalendar,
    alternativeChecks,
    topActions: verifiedFindings,
    limitations: [
      'Client-supplied redacted invoice/intake facts are kept separate from public StackPilot AI catalog snapshots.',
      'Estimated seat savings are pro-rata planning figures only — confirm bundle minimums and downgrade rules with each vendor.',
      'Currencies (e.g., INR and USD) are never summed together without an explicit client-approved FX rate.',
      'Missing renewal dates or billing cadences remain marked "unknown" and are never assumed or fabricated.',
      ...(synthetic ? ['SYNTHETIC DEMO DATA: All figures in this sample report are fictional for dry-run verification only.'] : [])
    ],
    qaPassed: true
  };
  validateAuditReport(report);
  const markdown = renderAuditReportMarkdown(report);
  return { report, markdown };
}

/**
 * Registers all 7 Phase 2 deterministic handlers into a runtime HandlerRegistry.
 */
export function registerAgencyAuditHandlers(handlerRegistry) {
  handlerRegistry.registerHandler(PHASE_2_ROLE_MAP.leadQualification, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => { validateAgencyProspect(inp); return true; },
    validateOutput: (out) => typeof out.score === 'number' && Array.isArray(out.reasons) && typeof out.tier === 'string',
    handler: ({ input }) => scoreAgencyProspect(input)
  });

  handlerRegistry.registerHandler(PHASE_2_ROLE_MAP.outreachDraft, {
    autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
    mode: 'dry-run',
    validateInput: (inp) => { validateAgencyProspect(inp.prospect); return true; },
    validateOutput: (out) => out.sent === false && typeof out.subject === 'string' && typeof out.body === 'string',
    handler: ({ input }) => buildOutreachDraft(input)
  });

  handlerRegistry.registerHandler(PHASE_2_ROLE_MAP.intakeValidator, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => {
      assertNoCredentialsOrSecrets(inp, 'intake');
      return Array.isArray(inp.subscriptions) && inp.subscriptions.length > 0;
    },
    validateOutput: (out) => Array.isArray(out.records) && out.records.length > 0 && out.credentialsRejected === true,
    handler: ({ input }) => ({
      credentialsRejected: true,
      recordCount: input.subscriptions.length,
      records: input.subscriptions.map((r, i) => validateSubscriptionRecord(r, i)),
      unknownRenewalCount: input.subscriptions.filter((r) => !r.renewalDate || r.renewalDate === 'unknown').length
    })
  });

  handlerRegistry.registerHandler(PHASE_2_ROLE_MAP.spendAnalyzer, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Array.isArray(inp.subscriptions) && typeof inp.asOfDate === 'string',
    validateOutput: (out) => Boolean(out.totalsByCurrency && Array.isArray(out.inventory) && Array.isArray(out.findings)),
    handler: ({ input }) => analyzeSubscriptions(input.subscriptions, { asOfDate: input.asOfDate })
  });

  handlerRegistry.registerHandler(PHASE_2_ROLE_MAP.alternativeCheck, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Array.isArray(inp.subscriptions),
    validateOutput: (out) => Array.isArray(out.checks),
    handler: ({ input }) => ({
      checks: crossReferenceCatalog(input.subscriptions)
    })
  });

  handlerRegistry.registerHandler(PHASE_2_ROLE_MAP.reportQaGate, {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    mode: 'dry-run',
    validateInput: (inp) => Boolean(inp.analysis && Array.isArray(inp.alternativeChecks) && typeof inp.prospectName === 'string'),
    validateOutput: (out) => out.report?.qaPassed === true && typeof out.markdown === 'string' && out.markdown.length > 50,
    handler: ({ input }) => buildAndVerifyAuditReport(input)
  });

  handlerRegistry.registerHandler(PHASE_2_ROLE_MAP.reportDelivery, {
    autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
    mode: 'dry-run',
    validateInput: (inp) => Boolean(inp.report?.qaPassed === true && typeof inp.markdown === 'string'),
    validateOutput: (out) => out.delivered === false && out.readyForManualHandoff === true && typeof out.exportPath === 'string',
    handler: ({ task, input, now }) => ({
      delivered: false,
      readyForManualHandoff: true,
      deliveryMode: 'dry-run-local-export',
      exportPath: task.outputRef,
      qaPassed: input.report.qaPassed,
      preparedAt: now
    })
  });

  return handlerRegistry;
}
