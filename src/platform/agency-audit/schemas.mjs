/**
 * Phase 2 — Agency Audit Workflow schemas & fail-closed validators.
 * Pure, deterministic, zero-cost validation with strict credential/PII rejection
 * and explicit currency isolation (never sums INR + USD without FX).
 */

export const BILLING_CADENCES = Object.freeze(['monthly', 'annual', 'unknown']);
export const FINDING_CATEGORIES = Object.freeze([
  'unused_seats',
  'overlap',
  'renewal_risk',
  'alternative_check',
  'unknown'
]);
export const CONFIDENCE_LEVELS = Object.freeze(['high', 'medium', 'low', 'unknown']);
export const OFFER_TIERS = Object.freeze({
  spend_audit_2999: Object.freeze({ id: 'spend_audit_2999', label: 'Software Spend Audit', priceINR: 2999 }),
  optimization_audit_4999: Object.freeze({ id: 'optimization_audit_4999', label: 'Agency Optimization Audit', priceINR: 4999 })
});

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  'password', 'passwd', 'pwd', 'secret', 'clientsecret',
  'apikey', 'token', 'authtoken', 'accesstoken', 'refreshtoken',
  'cardnumber', 'creditcard', 'debitcard', 'cvv', 'cvc', 'pin',
  'privatekey', 'ssn', 'aadhaar', 'pan', 'bankaccount'
]);

const SECRET_VALUE_PATTERNS = [
  /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})/,
  /\bBearer\s+[A-Za-z0-9._-]{10,}/i,
  /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE KEY-----/,
  /\b(?:\d[ -]*?){13,16}\b/
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

function normalizeKey(key) {
  return String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

/**
 * Recursively scans an object/array and rejects any credential-like key or secret value pattern.
 */
export function assertNoCredentialsOrSecrets(value, path = 'input') {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    for (const pat of SECRET_VALUE_PATTERNS) {
      if (pat.test(value)) {
        throw new Error(`Rejected secret/card-like value at ${path}`);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoCredentialsOrSecrets(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_CREDENTIAL_KEYS.has(normalizeKey(k))) {
        throw new Error(`Rejected forbidden credential/PII field "${k}" at ${path}`);
      }
      assertNoCredentialsOrSecrets(v, `${path}.${k}`);
    }
  }
}

export function roundMoney(amount) {
  return Math.round(amount * 100) / 100;
}

export function validateAgencyProspect(input) {
  if (!isPlainObject(input)) throw new Error('AgencyProspect must be an object');
  assertNoCredentialsOrSecrets(input, 'prospect');

  if (typeof input.name !== 'string' || !input.name.trim()) {
    throw new Error('AgencyProspect.name is required');
  }
  if (typeof input.category !== 'string' || !input.category.trim()) {
    throw new Error('AgencyProspect.category is required');
  }
  const teamSize = Number(input.teamSize);
  if (!Number.isInteger(teamSize) || teamSize < 1 || teamSize > 500) {
    throw new Error('AgencyProspect.teamSize must be an integer between 1 and 500');
  }
  const domain = typeof input.publicDomain === 'string' && input.publicDomain.trim()
    ? input.publicDomain.trim().toLowerCase()
    : 'unknown';
  const contactChannel = typeof input.contactChannel === 'string' && input.contactChannel.trim()
    ? input.contactChannel.trim()
    : 'unknown';
  const region = typeof input.region === 'string' && input.region.trim()
    ? input.region.trim()
    : 'unknown';
  const estimatedSaasTools = input.estimatedSaasTools === undefined || input.estimatedSaasTools === null
    ? null
    : Number(input.estimatedSaasTools);

  return Object.freeze({
    name: input.name.trim(),
    category: input.category.trim(),
    teamSize,
    publicDomain: domain,
    contactChannel,
    region,
    estimatedSaasTools: Number.isInteger(estimatedSaasTools) && estimatedSaasTools >= 0 ? estimatedSaasTools : null,
    icpScoreBreakdown: isPlainObject(input.icpScoreBreakdown) ? Object.freeze({ ...input.icpScoreBreakdown }) : null
  });
}

export function validateSubscriptionRecord(input, index = 0) {
  const label = `subscriptions[${index}]`;
  if (!isPlainObject(input)) throw new Error(`${label} must be an object`);
  assertNoCredentialsOrSecrets(input, label);

  if (typeof input.vendor !== 'string' || !input.vendor.trim()) {
    throw new Error(`${label}.vendor is required`);
  }
  const plan = typeof input.plan === 'string' && input.plan.trim() ? input.plan.trim() : 'unknown';
  const rawCadence = typeof input.billingCadence === 'string' ? input.billingCadence.trim().toLowerCase() : 'unknown';
  const billingCadence = BILLING_CADENCES.includes(rawCadence) ? rawCadence : 'unknown';

  const currency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : 'UNKNOWN';
  if (currency !== 'UNKNOWN' && !CURRENCY_RE.test(currency)) {
    throw new Error(`${label}.currency must be a 3-letter ISO code or UNKNOWN`);
  }

  const statedAmount = input.statedAmount === null || input.statedAmount === undefined || input.statedAmount === ''
    ? null
    : Number(input.statedAmount);
  if (statedAmount !== null && (!Number.isFinite(statedAmount) || statedAmount < 0)) {
    throw new Error(`${label}.statedAmount must be a non-negative number or null`);
  }

  const paidSeats = input.paidSeats === null || input.paidSeats === undefined
    ? null
    : Number(input.paidSeats);
  if (paidSeats !== null && (!Number.isInteger(paidSeats) || paidSeats < 0)) {
    throw new Error(`${label}.paidSeats must be a non-negative integer or null`);
  }

  const occupiedSeats = input.occupiedSeats === null || input.occupiedSeats === undefined
    ? null
    : Number(input.occupiedSeats);
  if (occupiedSeats !== null && (!Number.isInteger(occupiedSeats) || occupiedSeats < 0)) {
    throw new Error(`${label}.occupiedSeats must be a non-negative integer or null`);
  }

  const renewalDate = input.renewalDate && input.renewalDate !== 'unknown'
    ? (isValidIsoDate(input.renewalDate) ? input.renewalDate : 'unknown')
    : 'unknown';

  const noticeWindowDays = input.noticeWindowDays === null || input.noticeWindowDays === undefined
    ? null
    : Number(input.noticeWindowDays);
  if (noticeWindowDays !== null && (!Number.isInteger(noticeWindowDays) || noticeWindowDays < 0 || noticeWindowDays > 365)) {
    throw new Error(`${label}.noticeWindowDays must be an integer 0..365 or null`);
  }

  const sourceEvidenceRef = typeof input.sourceEvidenceRef === 'string' && input.sourceEvidenceRef.trim()
    ? input.sourceEvidenceRef.trim()
    : 'unknown';

  const rawConfidence = typeof input.confidence === 'string' ? input.confidence.trim().toLowerCase() : 'unknown';
  const confidence = CONFIDENCE_LEVELS.includes(rawConfidence) ? rawConfidence : 'unknown';

  return Object.freeze({
    vendor: input.vendor.trim(),
    plan,
    billingCadence,
    currency,
    statedAmount: statedAmount === null ? null : roundMoney(statedAmount),
    paidSeats,
    occupiedSeats,
    renewalDate,
    noticeWindowDays,
    sourceEvidenceRef,
    confidence
  });
}

export function validateAuditFinding(input, index = 0) {
  const label = `findings[${index}]`;
  if (!isPlainObject(input)) throw new Error(`${label} must be an object`);
  assertNoCredentialsOrSecrets(input, label);

  if (!FINDING_CATEGORIES.includes(input.category)) {
    throw new Error(`${label}.category must be one of ${FINDING_CATEGORIES.join(', ')}`);
  }
  if (typeof input.title !== 'string' || !input.title.trim()) {
    throw new Error(`${label}.title is required`);
  }
  if (typeof input.evidenceRef !== 'string' || !input.evidenceRef.trim()) {
    throw new Error(`${label}.evidenceRef is required`);
  }
  if (typeof input.assumptionNote !== 'string' || !input.assumptionNote.trim()) {
    throw new Error(`${label}.assumptionNote is required`);
  }
  const savings = input.estimatedAnnualSavingsOrNull === null || input.estimatedAnnualSavingsOrNull === undefined
    ? null
    : Number(input.estimatedAnnualSavingsOrNull);
  if (savings !== null && (!Number.isFinite(savings) || savings < 0)) {
    throw new Error(`${label}.estimatedAnnualSavingsOrNull must be non-negative or null`);
  }
  const currency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : 'UNKNOWN';
  if (savings !== null && !CURRENCY_RE.test(currency)) {
    throw new Error(`${label} with savings requires a 3-letter ISO currency`);
  }
  if (savings !== null && (input.evidenceRef === 'unknown' || input.evidenceRef.trim().length === 0)) {
    throw new Error(`${label} cannot claim estimated savings without a verified evidenceRef`);
  }

  return Object.freeze({
    category: input.category,
    title: input.title.trim(),
    vendor: typeof input.vendor === 'string' && input.vendor.trim() ? input.vendor.trim() : 'unknown',
    evidenceRef: input.evidenceRef.trim(),
    assumptionNote: input.assumptionNote.trim(),
    estimatedAnnualSavingsOrNull: savings === null ? null : roundMoney(savings),
    currency,
    priority: ['high', 'medium', 'low'].includes(input.priority) ? input.priority : 'medium'
  });
}

export function validateAuditReport(report) {
  if (!isPlainObject(report)) throw new Error('AuditReport must be an object');
  assertNoCredentialsOrSecrets(report, 'report');
  const required = [
    'executiveSummary',
    'inventory',
    'totalsByCurrency',
    'renewalCalendar',
    'topActions',
    'limitations',
    'qaPassed'
  ];
  for (const key of required) {
    if (!Object.hasOwn(report, key)) throw new Error(`AuditReport missing required field "${key}"`);
  }
  if (typeof report.executiveSummary !== 'string' || !report.executiveSummary.trim()) {
    throw new Error('AuditReport.executiveSummary is required');
  }
  if (!Array.isArray(report.inventory) || !Array.isArray(report.renewalCalendar) || !Array.isArray(report.topActions) || !Array.isArray(report.limitations)) {
    throw new Error('AuditReport list fields must be arrays');
  }
  if (!isPlainObject(report.totalsByCurrency)) {
    throw new Error('AuditReport.totalsByCurrency must be an object keyed by ISO currency');
  }
  if (typeof report.qaPassed !== 'boolean') {
    throw new Error('AuditReport.qaPassed must be a boolean');
  }
  // Never allow silently mixed currencies in totalsByCurrency
  for (const cur of Object.keys(report.totalsByCurrency)) {
    if (cur !== 'UNKNOWN' && !CURRENCY_RE.test(cur)) {
      throw new Error(`Invalid currency key "${cur}" in totalsByCurrency (never mix currencies)`);
    }
  }
  return true;
}
