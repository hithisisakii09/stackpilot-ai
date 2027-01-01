/**
 * Phase 3 — Recurring Service Automation strict schemas & validators.
 * Reuses credential/secret checks and subscription validation from Phase 2
 * without duplicating or rewriting Phase 1, 1B, or 2 modules.
 */
import {
  assertNoCredentialsOrSecrets,
  roundMoney,
  validateSubscriptionRecord
} from '../agency-audit/schemas.mjs';

export { assertNoCredentialsOrSecrets, roundMoney };

export const RISK_BUCKETS = Object.freeze(['within_30_days', 'within_60_days', 'within_90_days']);
export const FEEDBACK_SOURCES = Object.freeze(['post_audit', 'monthly_review']);
export const SENTIMENT_LEVELS = Object.freeze(['positive', 'neutral', 'negative']);
export const ALERT_STATUSES = Object.freeze(['open', 'suppressed_duplicate', 'approved_draft', 'resolved']);

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

function assertIsoDate(value, label) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))) {
    throw new Error(`Invalid ${label}: expected YYYY-MM-DD`);
  }
  return value;
}

function assertCurrency(value, label) {
  if (typeof value !== 'string' || !CURRENCY_RE.test(value)) {
    throw new Error(`Invalid ${label}: expected 3-letter ISO currency code`);
  }
  return value;
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid ${label}: expected non-empty string`);
  }
  return value.trim();
}

export function validateTotalsByCurrency(totals) {
  if (!totals || typeof totals !== 'object' || Array.isArray(totals)) {
    throw new Error('Invalid totalsByCurrency: expected object keyed by currency');
  }
  const out = {};
  for (const [currency, entry] of Object.entries(totals)) {
    if (currency.toUpperCase() === 'MIXED' || currency.toUpperCase() === 'ALL') {
      throw new Error('Refusing mixed currency total — currencies must remain separate');
    }
    assertCurrency(currency, `totalsByCurrency.${currency}`);
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Invalid totalsByCurrency.${currency} entry`);
    }
    if (typeof entry.monthlyEquivalent !== 'number' || !Number.isFinite(entry.monthlyEquivalent) || entry.monthlyEquivalent < 0) {
      throw new Error(`Invalid totalsByCurrency.${currency}.monthlyEquivalent`);
    }
    if (typeof entry.annualizedTotal !== 'number' || !Number.isFinite(entry.annualizedTotal) || entry.annualizedTotal < 0) {
      throw new Error(`Invalid totalsByCurrency.${currency}.annualizedTotal`);
    }
    if (!Number.isInteger(entry.subscriptionCount) || entry.subscriptionCount < 0) {
      throw new Error(`Invalid totalsByCurrency.${currency}.subscriptionCount`);
    }
    out[currency] = Object.freeze({
      monthlyEquivalent: roundMoney(entry.monthlyEquivalent),
      annualizedTotal: roundMoney(entry.annualizedTotal),
      subscriptionCount: entry.subscriptionCount
    });
  }
  return Object.freeze(out);
}

export function validateMonthlySnapshot(raw) {
  assertNoCredentialsOrSecrets(raw, 'MonthlySnapshot');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid MonthlySnapshot: expected object');
  }
  const organizationId = assertNonEmptyString(raw.organizationId, 'MonthlySnapshot.organizationId');
  const periodYYYYMM = typeof raw.periodYYYYMM === 'string' && PERIOD_RE.test(raw.periodYYYYMM)
    ? raw.periodYYYYMM
    : (() => { throw new Error('Invalid MonthlySnapshot.periodYYYYMM: expected YYYY-MM'); })();
  const asOfDate = assertIsoDate(raw.asOfDate, 'MonthlySnapshot.asOfDate');
  if (!Array.isArray(raw.subscriptions)) {
    throw new Error('Invalid MonthlySnapshot.subscriptions: expected array');
  }
  const subscriptions = raw.subscriptions.map((s, i) => validateSubscriptionRecord(s, i));
  const totalsByCurrency = validateTotalsByCurrency(raw.totalsByCurrency);
  const evidenceRefs = Array.isArray(raw.evidenceRefs)
    ? raw.evidenceRefs.map((ref, i) => assertNonEmptyString(ref, `MonthlySnapshot.evidenceRefs[${i}]`))
    : (() => { throw new Error('Invalid MonthlySnapshot.evidenceRefs: expected array'); })();

  return Object.freeze({
    organizationId,
    periodYYYYMM,
    asOfDate,
    subscriptions: Object.freeze(subscriptions),
    totalsByCurrency,
    evidenceRefs: Object.freeze(evidenceRefs)
  });
}

export function validateRenewalAlert(raw, index = 0) {
  assertNoCredentialsOrSecrets(raw, `RenewalAlert[${index}]`);
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid RenewalAlert[${index}]`);
  }
  const alertId = assertNonEmptyString(raw.alertId, `RenewalAlert[${index}].alertId`);
  const organizationId = assertNonEmptyString(raw.organizationId, `RenewalAlert[${index}].organizationId`);
  const vendor = assertNonEmptyString(raw.vendor, `RenewalAlert[${index}].vendor`);
  const renewalDate = assertIsoDate(raw.renewalDate, `RenewalAlert[${index}].renewalDate`);
  const noticeWindowDays = raw.noticeWindowDays === null || raw.noticeWindowDays === undefined
    ? null
    : (Number.isInteger(raw.noticeWindowDays) && raw.noticeWindowDays >= 0
        ? raw.noticeWindowDays
        : (() => { throw new Error(`Invalid RenewalAlert[${index}].noticeWindowDays`); })());
  if (typeof raw.daysUntilNotice !== 'number' || !Number.isFinite(raw.daysUntilNotice)) {
    throw new Error(`Invalid RenewalAlert[${index}].daysUntilNotice`);
  }
  if (!RISK_BUCKETS.includes(raw.riskBucket)) {
    throw new Error(`Invalid RenewalAlert[${index}].riskBucket: ${raw.riskBucket}`);
  }
  const dedupeKey = assertNonEmptyString(raw.dedupeKey, `RenewalAlert[${index}].dedupeKey`);
  if (!ALERT_STATUSES.includes(raw.status)) {
    throw new Error(`Invalid RenewalAlert[${index}].status: ${raw.status}`);
  }
  return Object.freeze({
    alertId,
    organizationId,
    vendor,
    renewalDate,
    noticeWindowDays,
    daysUntilNotice: raw.daysUntilNotice,
    riskBucket: raw.riskBucket,
    dedupeKey,
    status: raw.status
  });
}

export function validateSpendDiff(raw) {
  assertNoCredentialsOrSecrets(raw, 'SpendDiff');
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid SpendDiff');
  }
  const currency = assertCurrency(raw.currency, 'SpendDiff.currency');
  const previousPeriod = typeof raw.previousPeriod === 'string' && PERIOD_RE.test(raw.previousPeriod)
    ? raw.previousPeriod
    : (() => { throw new Error('Invalid SpendDiff.previousPeriod'); })();
  const currentPeriod = typeof raw.currentPeriod === 'string' && PERIOD_RE.test(raw.currentPeriod)
    ? raw.currentPeriod
    : (() => { throw new Error('Invalid SpendDiff.currentPeriod'); })();
  if (typeof raw.deltaAmount !== 'number' || !Number.isFinite(raw.deltaAmount)) {
    throw new Error('Invalid SpendDiff.deltaAmount');
  }
  if (!Array.isArray(raw.addedVendors) || !Array.isArray(raw.removedVendors) || !Array.isArray(raw.seatChanges) || !Array.isArray(raw.priceChanges)) {
    throw new Error('Invalid SpendDiff change arrays');
  }
  return Object.freeze({
    currency,
    previousPeriod,
    currentPeriod,
    deltaAmount: roundMoney(raw.deltaAmount),
    addedVendors: Object.freeze([...raw.addedVendors]),
    removedVendors: Object.freeze([...raw.removedVendors]),
    seatChanges: Object.freeze([...raw.seatChanges]),
    priceChanges: Object.freeze([...raw.priceChanges])
  });
}

export function validateCustomerFeedbackEntry(raw, index = 0) {
  assertNoCredentialsOrSecrets(raw, `CustomerFeedbackEntry[${index}]`);
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid CustomerFeedbackEntry[${index}]`);
  }
  const organizationId = assertNonEmptyString(raw.organizationId, `CustomerFeedbackEntry[${index}].organizationId`);
  if (!FEEDBACK_SOURCES.includes(raw.source)) {
    throw new Error(`Invalid CustomerFeedbackEntry[${index}].source: ${raw.source}`);
  }
  if (!SENTIMENT_LEVELS.includes(raw.sentiment)) {
    throw new Error(`Invalid CustomerFeedbackEntry[${index}].sentiment: ${raw.sentiment}`);
  }
  const objectionOrRequest = assertNonEmptyString(raw.objectionOrRequest, `CustomerFeedbackEntry[${index}].objectionOrRequest`);
  const recordedAt = assertIsoDate(raw.recordedAt, `CustomerFeedbackEntry[${index}].recordedAt`);

  return Object.freeze({
    organizationId,
    source: raw.source,
    sentiment: raw.sentiment,
    objectionOrRequest,
    recordedAt
  });
}

export function validateCeoRecurringBriefing(raw) {
  assertNoCredentialsOrSecrets(raw, 'CeoRecurringBriefing');
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid CeoRecurringBriefing');
  }
  assertNonEmptyString(raw.organizationId, 'CeoRecurringBriefing.organizationId');
  if (typeof raw.periodYYYYMM !== 'string' || !PERIOD_RE.test(raw.periodYYYYMM)) {
    throw new Error('Invalid CeoRecurringBriefing.periodYYYYMM');
  }
  assertIsoDate(raw.asOfDate, 'CeoRecurringBriefing.asOfDate');
  if (!Number.isInteger(raw.activeRecurringClients) || raw.activeRecurringClients < 0) {
    throw new Error('Invalid CeoRecurringBriefing.activeRecurringClients');
  }
  if (!raw.clearedMrrMinorByCurrency || typeof raw.clearedMrrMinorByCurrency !== 'object') {
    throw new Error('Invalid CeoRecurringBriefing.clearedMrrMinorByCurrency');
  }
  for (const key of Object.keys(raw.clearedMrrMinorByCurrency)) {
    assertCurrency(key, `CeoRecurringBriefing.clearedMrrMinorByCurrency.${key}`);
  }
  if (!Array.isArray(raw.pendingRenewals) || !Array.isArray(raw.openAlerts) || !Array.isArray(raw.topFeedbackThemes)) {
    throw new Error('Invalid CeoRecurringBriefing arrays');
  }
  if (!raw.revenueLedger || typeof raw.revenueLedger !== 'object') {
    throw new Error('Invalid CeoRecurringBriefing.revenueLedger');
  }
  return Object.freeze(raw);
}
