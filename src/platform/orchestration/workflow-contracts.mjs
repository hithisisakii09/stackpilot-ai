/**
 * Phase 1 central workflow contracts — pure, fail-closed, immutable Node ESM module.
 * Implements docs/phase-0-audit/workflow-contracts.md strictly without altering
 * the 41-role registry (all remain enabled: false) or live GitHub Actions workflows.
 *
 * No network calls, filesystem writes, payments, or external side effects occur here.
 */
import { createHash } from 'node:crypto';
import { createAgentRegistry } from '../agents/registry.mjs';
import { classifyAction } from '../contracts/actions.mjs';
import { fields, id, text, choice, integer, invalid } from '../contracts/validation.mjs';
import { redactSecrets } from '../ai/router.mjs';
import { getActiveAffiliateSlugs, hasActiveAffiliates } from '../../lib/outbound-links.mjs';

const REGISTRY = createAgentRegistry();

export const AUTONOMY_LEVELS = Object.freeze({
  AUTONOMOUS: 1,
  OWNER_APPROVAL_REQUIRED: 2,
  NEVER_DELEGATED: 3
});

export const TASK_STATUSES = Object.freeze([
  'QUEUED',
  'RUNNING',
  'WAITING_FOR_APPROVAL',
  'BLOCKED',
  'FAILED',
  'COMPLETED',
  'CANCELLED'
]);

export const BLOCKED_SOURCE_RESOLUTIONS = Object.freeze([
  'confirmed_unchanged',
  'updated_facts',
  'replaced_url',
  'retired_claim'
]);

export const ALLOWED_TASK_TRANSITIONS = Object.freeze({
  QUEUED: Object.freeze(['RUNNING', 'WAITING_FOR_APPROVAL', 'BLOCKED', 'CANCELLED']),
  RUNNING: Object.freeze(['COMPLETED', 'FAILED', 'WAITING_FOR_APPROVAL', 'BLOCKED', 'QUEUED', 'CANCELLED']),
  WAITING_FOR_APPROVAL: Object.freeze(['RUNNING', 'CANCELLED', 'BLOCKED']),
  BLOCKED: Object.freeze(['QUEUED', 'CANCELLED']),
  FAILED: Object.freeze(['QUEUED', 'CANCELLED']),
  COMPLETED: Object.freeze([]),
  CANCELLED: Object.freeze([])
});

const SHA256_DIGEST_RE = /^(?:sha256:)?[a-f0-9]{64}$/;
const ISO_UTC_MS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

function assertIsoTimestamp(value) {
  if (typeof value !== 'string' || !ISO_UTC_MS_RE.test(value)) invalid();
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed) || new Date(parsed).toISOString() !== value) invalid();
  return value;
}

function assertIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) invalid();
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) invalid();
  return value;
}

function assertSha256Digest(value) {
  if (typeof value !== 'string' || !SHA256_DIGEST_RE.test(value)) invalid();
  return value;
}

function assertHttpsUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) invalid();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    invalid();
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) invalid();
  return parsed.href;
}

function normalizeRoleId(roleId, registry = REGISTRY) {
  const validRoleId = id(roleId);
  if (!registry.get(validRoleId)) {
    throw new Error(`Unknown roleId outside verified ${registry.list().length}-role inventory`);
  }
  return validRoleId;
}

function parseTaskError(raw) {
  if (raw === null) return null;
  fields(raw, ['code', 'message', 'retryable', 'at']);
  if (typeof raw.retryable !== 'boolean') invalid();
  const safeMessage = redactSecrets(text(raw.message, 500));
  return Object.freeze({
    code: id(raw.code),
    message: safeMessage,
    retryable: raw.retryable,
    at: assertIsoTimestamp(raw.at)
  });
}

/**
 * Maps an action ID from src/platform/contracts/actions.mjs onto the Phase 1
 * 3-tier autonomy boundary. Unknown actions fail closed to Level 3 (Never Delegated).
 */
export function resolveAutonomyLevel(action) {
  const tier = classifyAction(action);
  if (tier === 'allowed') return AUTONOMY_LEVELS.AUTONOMOUS;
  if (tier === 'human_approval') return AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED;
  return AUTONOMY_LEVELS.NEVER_DELEGATED;
}

/**
 * Computes a deterministic sha256 idempotency key for a task window.
 */
export function computeIdempotencyKey({ workflowId, roleId, inputRef, windowBucket }) {
  const canonical = JSON.stringify({
    workflowId: id(workflowId),
    roleId: normalizeRoleId(roleId),
    inputRef: text(inputRef, 500),
    windowBucket: text(windowBucket, 64)
  });
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

/**
 * Computes a deterministic sha256 scope digest over an arbitrary immutable payload.
 */
export function computeScopeDigest(payload) {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  if (typeof serialized !== 'string' || !serialized.length) invalid();
  return `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

/**
 * Validates and freezes a Phase 1 immutable owner approval record.
 */
export function parseApprovalRecord(value) {
  fields(value, [
    'schemaVersion',
    'approvalId',
    'taskId',
    'decision',
    'decidedBy',
    'scopeDigest',
    'decidedAt',
    'expiresAt',
    'note'
  ]);
  if (value.schemaVersion !== 1) invalid();
  const decidedAt = assertIsoTimestamp(value.decidedAt);
  const expiresAt = assertIsoTimestamp(value.expiresAt);
  if (Date.parse(expiresAt) <= Date.parse(decidedAt)) invalid();
  const decidedBy = text(value.decidedBy, 64);
  if (decidedBy !== 'owner') {
    throw new Error('Only owner may issue approval records');
  }
  return Object.freeze({
    schemaVersion: 1,
    approvalId: id(value.approvalId),
    taskId: id(value.taskId),
    decision: choice(value.decision, ['APPROVED', 'DENIED']),
    decidedBy,
    scopeDigest: assertSha256Digest(value.scopeDigest),
    decidedAt,
    expiresAt,
    note: redactSecrets(text(value.note, 500))
  });
}

/**
 * Verifies an owner approval record binds strictly to the target task,
 * exact execution scope digest, and current clock.
 */
export function verifyApprovalForTask(rawApproval, rawTask, { expectedScopeDigest, now }) {
  const approval = parseApprovalRecord(rawApproval);
  const task = parseWorkflowTask(rawTask);
  const nowIso = assertIsoTimestamp(now);
  const expectedDigest = assertSha256Digest(expectedScopeDigest);

  if (approval.taskId !== task.taskId) {
    return Object.freeze({ valid: false, reason: 'approval-task-mismatch' });
  }
  if (approval.decision !== 'APPROVED') {
    return Object.freeze({ valid: false, reason: 'approval-denied' });
  }
  if (Date.parse(approval.expiresAt) <= Date.parse(nowIso)) {
    return Object.freeze({ valid: false, reason: 'approval-expired' });
  }
  if (approval.scopeDigest !== expectedDigest) {
    return Object.freeze({ valid: false, reason: 'approval-scope-mismatch' });
  }
  return Object.freeze({ valid: true, approvalId: approval.approvalId, reason: null });
}

/**
 * Validates and freezes the canonical Phase 1 task envelope.
 * Level 3 (Never Delegated) tasks cannot be queued, run, or awaiting execution approval.
 */
export function parseWorkflowTask(value, { registry = REGISTRY } = {}) {
  fields(value, [
    'schemaVersion',
    'taskId',
    'workflowId',
    'roleId',
    'organizationId',
    'status',
    'autonomyLevel',
    'idempotencyKey',
    'inputRef',
    'outputRef',
    'attempts',
    'maxAttempts',
    'lastError',
    'approvalRef',
    'createdAt',
    'updatedAt',
    'completedAt'
  ]);
  if (value.schemaVersion !== 1) invalid();
  const autonomyLevel = choice(value.autonomyLevel, [1, 2, 3]);
  const status = choice(value.status, TASK_STATUSES);
  const maxAttempts = integer(value.maxAttempts, 1, 3);
  const attempts = integer(value.attempts, 0, maxAttempts);
  const createdAt = assertIsoTimestamp(value.createdAt);
  const updatedAt = assertIsoTimestamp(value.updatedAt);
  if (Date.parse(updatedAt) < Date.parse(createdAt)) invalid();
  const completedAt = value.completedAt === null ? null : assertIsoTimestamp(value.completedAt);
  if (completedAt !== null && Date.parse(completedAt) < Date.parse(createdAt)) invalid();
  if ((status === 'COMPLETED' || status === 'CANCELLED') && completedAt === null) {
    invalid();
  }
  const approvalRef = value.approvalRef === null ? null : id(value.approvalRef);
  if (autonomyLevel === AUTONOMY_LEVELS.NEVER_DELEGATED && !['CANCELLED', 'FAILED'].includes(status)) {
    throw new Error('Level 3 (never-delegated) tasks must fail closed');
  }
  if (autonomyLevel === AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED && status === 'RUNNING' && approvalRef === null) {
    throw new Error('Level 2 task requires verified approvalRef before RUNNING');
  }
  return Object.freeze({
    schemaVersion: 1,
    taskId: id(value.taskId),
    workflowId: id(value.workflowId),
    roleId: normalizeRoleId(value.roleId, registry),
    organizationId: id(value.organizationId),
    status,
    autonomyLevel,
    idempotencyKey: assertSha256Digest(value.idempotencyKey),
    inputRef: text(value.inputRef, 500),
    outputRef: text(value.outputRef, 500),
    attempts,
    maxAttempts,
    lastError: parseTaskError(value.lastError),
    approvalRef,
    createdAt,
    updatedAt,
    completedAt
  });
}

/**
 * Transitions a task envelope under strict state-machine, autonomy, retry, and approval gates.
 */
export function transitionTaskStatus(rawTask, nextStatus, {
  now,
  approval = null,
  expectedScopeDigest = null,
  error = null
} = {}) {
  const task = parseWorkflowTask(rawTask);
  const target = choice(nextStatus, TASK_STATUSES);
  const nowIso = assertIsoTimestamp(now);

  if (!ALLOWED_TASK_TRANSITIONS[task.status].includes(target)) {
    throw new Error(`Invalid task transition: ${task.status} -> ${target}`);
  }
  if (task.autonomyLevel === AUTONOMY_LEVELS.NEVER_DELEGATED && target !== 'CANCELLED') {
    throw new Error('Level 3 task cannot transition past fail-closed stop');
  }

  let approvalRef = task.approvalRef;
  if (task.autonomyLevel === AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED && target === 'RUNNING') {
    if (!approval || !expectedScopeDigest) {
      throw new Error('Level 2 task requires owner approval and scopeDigest before RUNNING');
    }
    const check = verifyApprovalForTask(approval, task, { expectedScopeDigest, now: nowIso });
    if (!check.valid) {
      throw new Error(`Approval verification failed: ${check.reason}`);
    }
    approvalRef = check.approvalId;
  }

  let attempts = task.attempts;
  let lastError = error === null ? task.lastError : parseTaskError(error);
  if (target === 'RUNNING') {
    if (attempts >= task.maxAttempts) {
      throw new Error('Task has exhausted maxAttempts');
    }
    attempts += 1;
  }
  if (task.status === 'FAILED' && target === 'QUEUED') {
    if (!lastError || lastError.retryable !== true) {
      throw new Error('Permanent failure cannot be retried');
    }
    if (attempts >= task.maxAttempts) {
      throw new Error('Task has exhausted maxAttempts');
    }
  }

  const completedAt = (target === 'COMPLETED' || target === 'CANCELLED') ? nowIso : null;
  return parseWorkflowTask({
    ...task,
    status: target,
    attempts,
    lastError,
    approvalRef,
    updatedAt: nowIso,
    completedAt
  });
}

/**
 * In-memory idempotent task ledger keyed by idempotencyKey.
 * Prevents duplicate active/completed executions without requiring a paid database.
 */
export function createInMemoryTaskLedger() {
  const byId = new Map();
  const byKey = new Map();

  return Object.freeze({
    enqueue(rawTask) {
      const task = parseWorkflowTask(rawTask);
      if (byKey.has(task.idempotencyKey)) {
        return Object.freeze({ duplicate: true, task: byKey.get(task.idempotencyKey) });
      }
      if (byId.has(task.taskId)) {
        throw new Error(`Duplicate taskId: ${task.taskId}`);
      }
      byId.set(task.taskId, task);
      byKey.set(task.idempotencyKey, task);
      return Object.freeze({ duplicate: false, task });
    },
    get(taskId) {
      return typeof taskId === 'string' ? (byId.get(taskId) ?? null) : null;
    },
    list() {
      return Object.freeze([...byId.values()]);
    }
  });
}

/**
 * Validates and freezes a blocked-source review queue item for Agent 1 HTTP 401/403 hits.
 */
export function parseBlockedSourceItem(value) {
  fields(value, [
    'schemaVersion',
    'queueId',
    'url',
    'productId',
    'errorCode',
    'httpStatus',
    'firstBlockedAt',
    'lastAttemptAt',
    'priorCheckedAt',
    'status',
    'resolution',
    'manualVerifiedBy',
    'manualVerifiedAt'
  ]);
  if (value.schemaVersion !== 1) invalid();
  if (value.errorCode !== 'blocked_by_bot_protection') invalid();
  const httpStatus = choice(value.httpStatus, [401, 403]);
  const status = choice(value.status, ['awaiting_manual_review', 'resolved']);
  const firstBlockedAt = assertIsoTimestamp(value.firstBlockedAt);
  const lastAttemptAt = assertIsoTimestamp(value.lastAttemptAt);
  if (Date.parse(lastAttemptAt) < Date.parse(firstBlockedAt)) invalid();
  const resolution = value.resolution === null ? null : choice(value.resolution, BLOCKED_SOURCE_RESOLUTIONS);
  const manualVerifiedBy = value.manualVerifiedBy === null ? null : text(value.manualVerifiedBy, 64);
  const manualVerifiedAt = value.manualVerifiedAt === null ? null : assertIsoTimestamp(value.manualVerifiedAt);
  if (status === 'resolved' && (!resolution || !manualVerifiedBy || !manualVerifiedAt)) {
    throw new Error('Resolved blocked-source item requires resolution, manualVerifiedBy, and manualVerifiedAt');
  }
  if (status === 'awaiting_manual_review' && (resolution !== null || manualVerifiedBy !== null || manualVerifiedAt !== null)) {
    throw new Error('Unresolved blocked-source item cannot carry verification fields');
  }
  return Object.freeze({
    schemaVersion: 1,
    queueId: id(value.queueId),
    url: assertHttpsUrl(value.url),
    productId: id(value.productId),
    errorCode: 'blocked_by_bot_protection',
    httpStatus,
    firstBlockedAt,
    lastAttemptAt,
    priorCheckedAt: value.priorCheckedAt === null ? null : assertIsoDate(value.priorCheckedAt),
    status,
    resolution,
    manualVerifiedBy,
    manualVerifiedAt
  });
}

/**
 * Resolves a blocked-source review item only with explicit human attribution.
 */
export function resolveBlockedSourceItem(rawItem, { resolution, manualVerifiedBy, manualVerifiedAt }) {
  const item = parseBlockedSourceItem(rawItem);
  return parseBlockedSourceItem({
    ...item,
    status: 'resolved',
    resolution,
    manualVerifiedBy,
    manualVerifiedAt
  });
}

/**
 * Converts Agent 1 monitor output rows with status === 'blocked_by_bot_protection'
 * into frozen review-queue entries without altering priorCheckedAt.
 */
export function buildBlockedSourceQueueItems(monitorResult, { fingerprints = null, now }) {
  const nowIso = assertIsoTimestamp(now);
  const datePart = nowIso.slice(0, 10);
  const urlMeta = fingerprints?.urls && typeof fingerprints.urls === 'object' ? fingerprints.urls : {};
  const results = Array.isArray(monitorResult?.results) ? monitorResult.results : [];
  const items = [];
  for (const row of results) {
    if (!row || row.status !== 'blocked_by_bot_protection') continue;
    const rawPriorTs = urlMeta[row.url]?.lastCheckedAt;
    const priorCheckedAt = typeof rawPriorTs === 'string' && ISO_DATE_RE.test(rawPriorTs.slice(0, 10))
      ? rawPriorTs.slice(0, 10)
      : null;
    const slugHint = String(row.references?.[0]?.productId || row.references?.[0]?.slug || 'vendor')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'vendor';
    const hashPrefix = createHash('sha256').update(row.url).digest('hex').slice(0, 8);
    const queueId = `blocked-${slugHint}-${hashPrefix}-${datePart}`.slice(0, 64).replace(/-+$/, '');
    items.push(parseBlockedSourceItem({
      schemaVersion: 1,
      queueId,
      url: row.url,
      productId: slugHint,
      errorCode: 'blocked_by_bot_protection',
      httpStatus: row.httpStatus === 401 ? 401 : 403,
      firstBlockedAt: nowIso,
      lastAttemptAt: nowIso,
      priorCheckedAt,
      status: 'awaiting_manual_review',
      resolution: null,
      manualVerifiedBy: null,
      manualVerifiedAt: null
    }));
  }
  return Object.freeze(items);
}

/**
 * Strictly separates cleared real payments from estimates, clicks, and pending commissions.
 * Never sums non-settled amounts into clearedRevenue.
 */
export function summarizeRevenueEvents(events = [], { telemetryConnected = false } = {}) {
  if (!Array.isArray(events)) invalid();
  if (typeof telemetryConnected !== 'boolean') invalid();
  let outboundClicks = 0;
  const estimatedByCurrency = new Map();
  const pendingByCurrency = new Map();
  const clearedByCurrency = new Map();

  for (const event of events) {
    fields(
      event,
      ['kind'],
      ['currency', 'amountMinor', 'status', 'externalStatementRef', 'settlementDate', 'count']
    );
    if (event.kind === 'outbound_click') {
      const count = event.count === undefined ? 1 : integer(event.count, 0, 1000000000);
      outboundClicks += count;
      continue;
    }
    const currency = typeof event.currency === 'string' && CURRENCY_RE.test(event.currency)
      ? event.currency
      : invalid();
    const amountMinor = integer(event.amountMinor, 0, Number.MAX_SAFE_INTEGER);
    if (event.kind === 'estimate') {
      estimatedByCurrency.set(currency, (estimatedByCurrency.get(currency) || 0) + amountMinor);
    } else if (event.kind === 'pending_commission') {
      pendingByCurrency.set(currency, (pendingByCurrency.get(currency) || 0) + amountMinor);
    } else if (event.kind === 'cleared_payment') {
      if (event.status !== 'settled' || typeof event.externalStatementRef !== 'string' || !event.externalStatementRef.trim()) {
        throw new Error('Cleared payment requires status: settled and externalStatementRef');
      }
      assertIsoDate(event.settlementDate);
      clearedByCurrency.set(currency, (clearedByCurrency.get(currency) || 0) + amountMinor);
    } else {
      invalid();
    }
  }

  const freezeMap = (m) => Object.freeze(Object.fromEntries([...m.entries()].sort(([a], [b]) => a.localeCompare(b))));
  return Object.freeze({
    telemetryStatus: telemetryConnected ? 'connected' : 'not_connected',
    outboundClicks: telemetryConnected || outboundClicks > 0 ? outboundClicks : null,
    estimatedValueMinorByCurrency: freezeMap(estimatedByCurrency),
    pendingCommissionsMinorByCurrency: freezeMap(pendingByCurrency),
    clearedRevenueMinorByCurrency: freezeMap(clearedByCurrency)
  });
}

/**
 * Loads operating-policy.json alongside affiliate-programs.json runtime truth
 * WITHOUT mutating either file or activating any affiliate program.
 * Surfaces the historical mismatch when affiliateActivationApproved === false
 * while active affiliate slugs exist in affiliate-programs.json (e.g. cloudways).
 */
export function loadPhase1PolicyStatus(policy, programs) {
  fields(policy, [
    'policyVersion',
    'monthlyBudgetINR',
    'delegatedSpendINR',
    'hostingCandidate',
    'commercialHostingApproved',
    'productionLaunchApproved',
    'affiliateActivationApproved',
    'paidServicesApproved'
  ]);
  const activeAffiliateSlugs = Object.freeze(getActiveAffiliateSlugs(programs));
  const affiliatesActive = hasActiveAffiliates(programs);
  const discrepancies = [];
  if (policy.affiliateActivationApproved === false && affiliatesActive) {
    discrepancies.push(Object.freeze({
      code: 'policy-vs-affiliate-programs-mismatch',
      message:
        `config/operating-policy.json sets affiliateActivationApproved=false while src/data/affiliate-programs.json ` +
        `activates [${activeAffiliateSlugs.join(', ')}] via src/lib/outbound-links.mjs. ` +
        `No new affiliate programs are activated automatically; reconcile policy flag explicitly with owner sign-off.`
    }));
  }
  return Object.freeze({
    monthlyBudgetINR: policy.monthlyBudgetINR,
    delegatedSpendINR: policy.delegatedSpendINR,
    hostingCandidate: policy.hostingCandidate,
    paidServicesApproved: policy.paidServicesApproved,
    productionLaunchApproved: policy.productionLaunchApproved,
    affiliateActivationApproved: policy.affiliateActivationApproved,
    activeAffiliateSlugs,
    affiliatesActive,
    discrepancies: Object.freeze(discrepancies)
  });
}
