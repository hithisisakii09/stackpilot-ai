/**
 * Phase 4 — Full Business Intelligence & Unified Ops Snapshot schemas.
 * Strictly reuses credential/secret checks and rounding helpers from Phase 2
 * without duplicating or rewriting Phases 1–3 modules.
 */
import { assertNoCredentialsOrSecrets, roundMoney } from '../agency-audit/schemas.mjs';

export { assertNoCredentialsOrSecrets, roundMoney };

export const CONFIDENCE_LEVELS = Object.freeze(['high', 'medium', 'low', 'unknown']);
export const ACTION_PRIORITIES = Object.freeze(['critical', 'high', 'medium', 'low']);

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

function assertNonNegInt(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}: expected non-negative integer`);
  }
  return value;
}

export function validateMarketSignal(raw, index = 0) {
  assertNoCredentialsOrSecrets(raw, `MarketSignal[${index}]`);
  if (!raw || typeof raw !== 'object') throw new Error(`Invalid MarketSignal[${index}]`);
  const source = assertNonEmptyString(raw.source, `MarketSignal[${index}].source`);
  const category = assertNonEmptyString(raw.category, `MarketSignal[${index}].category`);
  const observation = assertNonEmptyString(raw.observation, `MarketSignal[${index}].observation`);
  const evidenceRef = assertNonEmptyString(raw.evidenceRef, `MarketSignal[${index}].evidenceRef`);
  const observedAt = assertIsoDate(raw.observedAt, `MarketSignal[${index}].observedAt`);
  const confidence = raw.confidence || 'unknown';
  if (!CONFIDENCE_LEVELS.includes(confidence)) {
    throw new Error(`Invalid MarketSignal[${index}].confidence: ${confidence}`);
  }
  return Object.freeze({ source, category, observation, evidenceRef, observedAt, confidence });
}

export function validateCompetitorBenchmark(raw, index = 0) {
  assertNoCredentialsOrSecrets(raw, `CompetitorBenchmark[${index}]`);
  if (!raw || typeof raw !== 'object') throw new Error(`Invalid CompetitorBenchmark[${index}]`);
  const name = assertNonEmptyString(raw.name, `CompetitorBenchmark[${index}].name`);
  const positioning = assertNonEmptyString(raw.positioning, `CompetitorBenchmark[${index}].positioning`);
  const pricingModelOrNull = raw.pricingModelOrNull === null || raw.pricingModelOrNull === undefined
    ? null
    : assertNonEmptyString(raw.pricingModelOrNull, `CompetitorBenchmark[${index}].pricingModelOrNull`);
  const differentiator = assertNonEmptyString(raw.differentiator, `CompetitorBenchmark[${index}].differentiator`);
  const sourceUrl = assertNonEmptyString(raw.sourceUrl, `CompetitorBenchmark[${index}].sourceUrl`);
  if (!/^https:\/\//i.test(sourceUrl)) {
    throw new Error(`Invalid CompetitorBenchmark[${index}].sourceUrl: expected https:// URL`);
  }
  const checkedAt = assertIsoDate(raw.checkedAt, `CompetitorBenchmark[${index}].checkedAt`);
  return Object.freeze({ name, positioning, pricingModelOrNull, differentiator, sourceUrl, checkedAt });
}

export function validateFunnelSnapshot(raw) {
  assertNoCredentialsOrSecrets(raw, 'FunnelSnapshot');
  if (!raw || typeof raw !== 'object') throw new Error('Invalid FunnelSnapshot');
  const prospects = assertNonNegInt(raw.prospects, 'FunnelSnapshot.prospects');
  const contacted = assertNonNegInt(raw.contacted, 'FunnelSnapshot.contacted');
  const conversations = assertNonNegInt(raw.conversations, 'FunnelSnapshot.conversations');
  const offersPresented = assertNonNegInt(raw.offersPresented, 'FunnelSnapshot.offersPresented');
  const paidPilots = assertNonNegInt(raw.paidPilots, 'FunnelSnapshot.paidPilots');
  const recurringCustomers = assertNonNegInt(raw.recurringCustomers, 'FunnelSnapshot.recurringCustomers');
  const objections = Array.isArray(raw.objections)
    ? raw.objections.map((o, i) => assertNonEmptyString(o, `FunnelSnapshot.objections[${i}]`))
    : (() => { throw new Error('Invalid FunnelSnapshot.objections: expected array'); })();
  return Object.freeze({
    prospects,
    contacted,
    conversations,
    offersPresented,
    paidPilots,
    recurringCustomers,
    objections: Object.freeze(objections)
  });
}

export function validateOperatingCostLedger(entries = []) {
  assertNoCredentialsOrSecrets(entries, 'OperatingCostLedger');
  if (!Array.isArray(entries)) throw new Error('Invalid OperatingCostLedger: expected array');
  const totalsByCurrency = {};
  const normalized = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || typeof entry !== 'object') throw new Error(`Invalid OperatingCostLedger[${i}]`);
    const item = assertNonEmptyString(entry.item, `OperatingCostLedger[${i}].item`);
    const category = assertNonEmptyString(entry.category || 'infra', `OperatingCostLedger[${i}].category`);
    const currency = assertCurrency(entry.currency, `OperatingCostLedger[${i}].currency`);
    if (currency.toUpperCase() === 'MIXED' || currency.toUpperCase() === 'ALL') {
      throw new Error('Refusing mixed currency operating cost entry');
    }
    const monthlyAmountMinor = assertNonNegInt(entry.monthlyAmountMinor, `OperatingCostLedger[${i}].monthlyAmountMinor`);
    const note = typeof entry.note === 'string' ? entry.note.trim() : '';
    normalized.push(Object.freeze({ item, category, currency, monthlyAmountMinor, note }));
    totalsByCurrency[currency] = (totalsByCurrency[currency] || 0) + monthlyAmountMinor;
  }
  return Object.freeze({
    entries: Object.freeze(normalized),
    totalsMinorByCurrency: Object.freeze(totalsByCurrency)
  });
}

export function validateUnifiedBusinessReport(raw) {
  assertNoCredentialsOrSecrets(raw, 'UnifiedBusinessReport');
  if (!raw || typeof raw !== 'object') throw new Error('Invalid UnifiedBusinessReport');
  assertNonEmptyString(raw.organizationId, 'UnifiedBusinessReport.organizationId');
  assertIsoDate(raw.asOfDate, 'UnifiedBusinessReport.asOfDate');
  if (!Array.isArray(raw.topNextActions) || raw.topNextActions.length > 5) {
    throw new Error('Invalid UnifiedBusinessReport.topNextActions: expected array of at most 5 items');
  }
  if (!raw.funnelHealth || typeof raw.funnelHealth !== 'object') {
    throw new Error('Invalid UnifiedBusinessReport.funnelHealth');
  }
  if (!raw.revenueVsCosts || typeof raw.revenueVsCosts !== 'object') {
    throw new Error('Invalid UnifiedBusinessReport.revenueVsCosts');
  }
  if (!raw.policyStatus || typeof raw.policyStatus !== 'object') {
    throw new Error('Invalid UnifiedBusinessReport.policyStatus');
  }
  return Object.freeze(raw);
}
