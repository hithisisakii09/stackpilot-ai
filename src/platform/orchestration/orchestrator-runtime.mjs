/**
 * Phase 1B orchestrator runtime — composes directly on top of
 * src/platform/orchestration/workflow-contracts.mjs without rewriting or duplicating
 * any Phase 1 contract validation, autonomy classification, or approval logic.
 *
 * Strictly zero-cost, local-only, fail-closed:
 * - Level 1: executes registered handler, validates structured input & output, logs audit.
 * - Level 2: pauses at WAITING_FOR_APPROVAL until verified owner approval is attached.
 * - Level 3: strictly denied (never runs, even if an approval object is passed).
 */
import { redactSecrets } from '../ai/router.mjs';
import { id, text } from '../contracts/validation.mjs';
import {
  AUTONOMY_LEVELS,
  TASK_STATUSES,
  computeIdempotencyKey,
  computeScopeDigest,
  createInMemoryTaskLedger,
  parseApprovalRecord,
  parseWorkflowTask,
  resolveAutonomyLevel,
  transitionTaskStatus,
  verifyApprovalForTask
} from './workflow-contracts.mjs';

function isStructuredObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function defaultExpiresAt(nowIso) {
  return new Date(Date.parse(nowIso) + 7 * 24 * 60 * 60 * 1000).toISOString();
}

export function createOrchestrator({
  ledger = createInMemoryTaskLedger(),
  handlerRegistry,
  clock = () => new Date().toISOString(),
  store = null,
  defaultOrganizationId = 'stackpilot-ai'
} = {}) {
  if (!handlerRegistry || typeof handlerRegistry.getHandler !== 'function') {
    throw new Error('createOrchestrator requires a valid handlerRegistry');
  }

  const workflows = new Map();
  const tasks = new Map();
  const inputs = new Map();
  const scopeDigests = new Map();
  const outputs = new Map();
  const approvals = new Map();
  const failures = [];
  const auditLog = [];

  function now() {
    const value = clock();
    if (typeof value !== 'string') throw new Error('Orchestrator clock must return an ISO timestamp string');
    return value;
  }

  function recordAudit(eventType, { workflowId = null, taskId = null, roleId = null, autonomyLevel = null, detail = null } = {}) {
    const entry = Object.freeze({
      seq: auditLog.length + 1,
      at: now(),
      eventType,
      workflowId,
      taskId,
      roleId,
      autonomyLevel,
      detail: detail ? redactSecrets(String(detail)) : null
    });
    auditLog.push(entry);
    return entry;
  }

  function recordFailure(task, code, message, { retryable = false } = {}) {
    const item = Object.freeze({
      taskId: task.taskId,
      workflowId: task.workflowId,
      roleId: task.roleId,
      autonomyLevel: task.autonomyLevel,
      code,
      message: redactSecrets(String(message)),
      retryable: Boolean(retryable),
      attempts: task.attempts,
      at: now()
    });
    failures.push(item);
    return item;
  }

  function setTask(nextTask) {
    tasks.set(nextTask.taskId, nextTask);
    return nextTask;
  }

  function persist() {
    if (!store) return;
    store.save({
      workflows: [...workflows.values()],
      tasks: [...tasks.values()],
      inputs: Object.fromEntries(inputs.entries()),
      scopeDigests: Object.fromEntries(scopeDigests.entries()),
      outputs: Object.fromEntries(outputs.entries()),
      approvals: Object.fromEntries(approvals.entries()),
      failures: [...failures],
      audit: [...auditLog]
    });
  }

  if (store) {
    const loaded = store.load();
    for (const wf of loaded.workflows) {
      if (wf && typeof wf.workflowId === 'string') workflows.set(wf.workflowId, wf);
    }
    for (const rawTask of loaded.tasks) {
      const task = parseWorkflowTask(rawTask);
      ledger.enqueue(task);
      tasks.set(task.taskId, task);
    }
    for (const [k, v] of Object.entries(loaded.inputs || {})) inputs.set(k, v);
    for (const [k, v] of Object.entries(loaded.scopeDigests || {})) scopeDigests.set(k, v);
    for (const [k, v] of Object.entries(loaded.outputs || {})) outputs.set(k, v);
    for (const [k, v] of Object.entries(loaded.approvals || {})) approvals.set(k, parseApprovalRecord(v));
    for (const f of loaded.failures || []) failures.push(Object.freeze({ ...f }));
    for (const a of loaded.audit || []) auditLog.push(Object.freeze({ ...a }));
  }

  function enqueueWorkflow({ workflowId, organizationId = defaultOrganizationId, steps }) {
    const validWorkflowId = id(workflowId);
    const validOrgId = id(organizationId);
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new Error('Workflow must define at least one step');
    }

    const ts = now();
    const existingWf = workflows.get(validWorkflowId);
    const wfRecord = existingWf
      ? { ...existingWf, updatedAt: ts }
      : {
          workflowId: validWorkflowId,
          organizationId: validOrgId,
          status: 'active',
          taskIds: [],
          createdAt: ts,
          updatedAt: ts
        };

    const enqueued = [];
    const duplicates = [];

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (!step || typeof step !== 'object') {
        throw new Error(`Invalid workflow step at index ${i}`);
      }
      const roleId = id(step.roleId);
      const taskId = id(step.taskId || `${validWorkflowId}-step-${i + 1}`);
      const autonomyLevel = step.autonomyLevel !== undefined
        ? step.autonomyLevel
        : resolveAutonomyLevel(step.action || 'research-market');
      const inputPayload = step.input !== undefined ? step.input : { step: i + 1, workflowId: validWorkflowId };
      const inputRef = text(step.inputRef || `workflow:${validWorkflowId}#step-${i + 1}`, 500);
      const outputRef = text(step.outputRef || `artifacts/tasks/${taskId}.json`, 500);
      const windowBucket = text(step.windowBucket || ts.slice(0, 10), 64);
      const maxAttempts = step.maxAttempts !== undefined ? step.maxAttempts : 3;

      const idempotencyKey = step.idempotencyKey || computeIdempotencyKey({
        workflowId: validWorkflowId,
        roleId,
        inputRef,
        windowBucket
      });
      const scopeDigest = computeScopeDigest({
        workflowId: validWorkflowId,
        taskId,
        roleId,
        autonomyLevel,
        input: inputPayload
      });

      const isLevel3 = autonomyLevel === AUTONOMY_LEVELS.NEVER_DELEGATED;
      const task = parseWorkflowTask({
        schemaVersion: 1,
        taskId,
        workflowId: validWorkflowId,
        roleId,
        organizationId: validOrgId,
        status: isLevel3 ? 'CANCELLED' : 'QUEUED',
        autonomyLevel,
        idempotencyKey,
        inputRef,
        outputRef,
        attempts: 0,
        maxAttempts,
        lastError: isLevel3
          ? { code: 'level-3-denied', message: 'Level 3 (never-delegated) action denied by policy.', retryable: false, at: ts }
          : null,
        approvalRef: null,
        createdAt: ts,
        updatedAt: ts,
        completedAt: isLevel3 ? ts : null
      });

      const result = ledger.enqueue(task);
      if (result.duplicate) {
        duplicates.push(result.task);
        recordAudit('task_duplicate_skipped', {
          workflowId: validWorkflowId,
          taskId: result.task.taskId,
          roleId,
          autonomyLevel,
          detail: `Skipped duplicate idempotencyKey ${idempotencyKey.slice(0, 19)}...`
        });
        continue;
      }

      setTask(result.task);
      inputs.set(task.taskId, inputPayload);
      scopeDigests.set(task.taskId, scopeDigest);
      if (!wfRecord.taskIds.includes(task.taskId)) wfRecord.taskIds.push(task.taskId);
      enqueued.push(result.task);

      if (isLevel3) {
        recordFailure(task, 'level-3-denied', 'Level 3 (never-delegated) task strictly denied at enqueue.', { retryable: false });
        recordAudit('task_denied', {
          workflowId: validWorkflowId,
          taskId: task.taskId,
          roleId,
          autonomyLevel,
          detail: 'Level 3 actions are never delegated or approved for automation.'
        });
      } else {
        recordAudit('task_enqueued', {
          workflowId: validWorkflowId,
          taskId: task.taskId,
          roleId,
          autonomyLevel,
          detail: `Enqueued step ${i + 1} (${roleId})`
        });
      }
    }

    workflows.set(validWorkflowId, wfRecord);
    persist();
    return Object.freeze({
      workflowId: validWorkflowId,
      enqueued: Object.freeze(enqueued),
      duplicates: Object.freeze(duplicates)
    });
  }

  function nextEligibleTask() {
    for (const wf of workflows.values()) {
      if (wf.status !== 'active') continue;
      for (const taskId of wf.taskIds) {
        const task = tasks.get(taskId);
        if (!task) continue;
        if (task.status === 'QUEUED') return task;
        if (task.status === 'WAITING_FOR_APPROVAL' && approvals.has(task.taskId)) {
          return task;
        }
        // Preserve step ordering inside a workflow: stop if an earlier step is still waiting/failed.
        if (task.status === 'WAITING_FOR_APPROVAL' || task.status === 'RUNNING') {
          break;
        }
      }
    }
    return null;
  }

  function executeHandler(task, entry, inputPayload, approvedRecord = null) {
    const expectedScopeDigest = scopeDigests.get(task.taskId);
    const startTs = now();

    let runningTask;
    try {
      runningTask = setTask(transitionTaskStatus(task, 'RUNNING', {
        now: startTs,
        approval: approvedRecord,
        expectedScopeDigest
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const denied = setTask(transitionTaskStatus(task, 'CANCELLED', {
        now: startTs,
        error: { code: 'approval-rejected', message: msg, retryable: false, at: startTs }
      }));
      recordFailure(denied, 'approval-rejected', msg, { retryable: false });
      recordAudit('task_denied', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: msg
      });
      persist();
      return Object.freeze({ action: 'denied', task: denied, error: msg });
    }

    recordAudit('task_started', {
      workflowId: task.workflowId,
      taskId: task.taskId,
      roleId: task.roleId,
      autonomyLevel: task.autonomyLevel,
      detail: `Attempt ${runningTask.attempts}/${runningTask.maxAttempts} (${entry.mode})`
    });

    // Validate structured input contract
    try {
      const ok = entry.validateInput(inputPayload);
      if (ok === false) throw new Error('Input contract validation returned false');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid task input';
      const failed = setTask(transitionTaskStatus(runningTask, 'FAILED', {
        now: now(),
        error: { code: 'invalid-input', message: msg, retryable: false, at: now() }
      }));
      recordFailure(failed, 'invalid-input', msg, { retryable: false });
      recordAudit('task_failed', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: msg
      });
      persist();
      return Object.freeze({ action: 'failed', task: failed, error: msg });
    }

    let rawOutput;
    try {
      rawOutput = entry.handler({ task: runningTask, input: inputPayload, now: now(), mode: entry.mode });
    } catch (err) {
      const errTs = now();
      const rawMessage = err instanceof Error ? err.message : String(err);
      const safeMessage = redactSecrets(rawMessage);
      const isRetryable = Boolean(err && typeof err === 'object' && err.retryable === true);
      const errCode = (err && typeof err === 'object' && typeof err.code === 'string' && /^[a-z][a-z0-9-]{2,63}$/.test(err.code))
        ? err.code
        : (isRetryable ? 'transient-error' : 'handler-error');

      const failed = setTask(transitionTaskStatus(runningTask, 'FAILED', {
        now: errTs,
        error: { code: errCode, message: safeMessage, retryable: isRetryable, at: errTs }
      }));

      if (isRetryable && failed.attempts < failed.maxAttempts) {
        const requeued = setTask(transitionTaskStatus(failed, 'QUEUED', {
          now: errTs,
          error: failed.lastError
        }));
        recordAudit('task_retry_scheduled', {
          workflowId: task.workflowId,
          taskId: task.taskId,
          roleId: task.roleId,
          autonomyLevel: task.autonomyLevel,
          detail: `Retry scheduled after ${errCode} (${requeued.attempts}/${requeued.maxAttempts}): ${safeMessage}`
        });
        persist();
        return Object.freeze({ action: 'requeued', task: requeued, error: safeMessage });
      }

      recordFailure(failed, errCode, safeMessage, { retryable: isRetryable });
      recordAudit('task_failed', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: `${errCode}: ${safeMessage}`
      });
      persist();
      return Object.freeze({ action: 'failed', task: failed, error: safeMessage });
    }

    // Validate structured output contract — never accept bare { ok: true } alone
    try {
      const isBareOk =
        isStructuredObject(rawOutput) &&
        Object.keys(rawOutput).length === 1 &&
        rawOutput.ok === true;
      if (!isStructuredObject(rawOutput) || isBareOk) {
        throw new Error('Handler output must be a structured contract object, not bare { ok: true }');
      }
      const valid = entry.validateOutput(rawOutput);
      if (valid === false) {
        throw new Error('Output contract validation returned false');
      }
    } catch (err) {
      const errTs = now();
      const msg = err instanceof Error ? err.message : 'Invalid handler output';
      const failed = setTask(transitionTaskStatus(runningTask, 'FAILED', {
        now: errTs,
        error: { code: 'invalid-output', message: msg, retryable: false, at: errTs }
      }));
      recordFailure(failed, 'invalid-output', msg, { retryable: false });
      recordAudit('task_failed', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: msg
      });
      persist();
      return Object.freeze({ action: 'failed', task: failed, error: msg });
    }

    const doneTs = now();
    outputs.set(task.taskId, rawOutput);
    const completed = setTask(transitionTaskStatus(runningTask, 'COMPLETED', { now: doneTs }));
    recordAudit('task_completed', {
      workflowId: task.workflowId,
      taskId: task.taskId,
      roleId: task.roleId,
      autonomyLevel: task.autonomyLevel,
      detail: `Completed with validated structured output (${Object.keys(rawOutput).join(', ')})`
    });
    persist();
    return Object.freeze({ action: 'completed', task: completed, output: rawOutput });
  }

  function runNext() {
    const task = nextEligibleTask();
    if (!task) {
      return Object.freeze({ action: 'idle', task: null });
    }

    if (task.autonomyLevel === AUTONOMY_LEVELS.NEVER_DELEGATED) {
      const denied = setTask(transitionTaskStatus(task, 'CANCELLED', {
        now: now(),
        error: { code: 'level-3-denied', message: 'Level 3 task strictly denied.', retryable: false, at: now() }
      }));
      recordFailure(denied, 'level-3-denied', 'Level 3 task strictly denied.', { retryable: false });
      recordAudit('task_denied', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: 'Level 3 task strictly denied.'
      });
      persist();
      return Object.freeze({ action: 'denied', task: denied });
    }

    const entry = handlerRegistry.getHandler(task.roleId);
    if (!entry) {
      const ts = now();
      const running = setTask(transitionTaskStatus(task, 'RUNNING', { now: ts }));
      const failed = setTask(transitionTaskStatus(running, 'FAILED', {
        now: ts,
        error: { code: 'unregistered-handler', message: `No runtime handler registered for ${task.roleId}`, retryable: false, at: ts }
      }));
      recordFailure(failed, 'unregistered-handler', `No runtime handler registered for ${task.roleId}`, { retryable: false });
      recordAudit('task_failed', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: `No runtime handler registered for ${task.roleId}`
      });
      persist();
      return Object.freeze({ action: 'failed', task: failed });
    }

    if (task.autonomyLevel === AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED && !approvals.has(task.taskId)) {
      const waiting = setTask(transitionTaskStatus(task, 'WAITING_FOR_APPROVAL', { now: now() }));
      recordAudit('awaiting_approval', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: `Paused for owner approval (scopeDigest=${(scopeDigests.get(task.taskId) || '').slice(0, 19)}...)`
      });
      persist();
      return Object.freeze({ action: 'awaiting_approval', task: waiting });
    }

    const approvedRecord = approvals.get(task.taskId) || null;
    const inputPayload = inputs.get(task.taskId);
    return executeHandler(task, entry, inputPayload, approvedRecord);
  }

  function runUntilBlocked({ maxSteps = 100 } = {}) {
    const processed = [];
    for (let i = 0; i < maxSteps; i += 1) {
      const result = runNext();
      if (result.action === 'idle') break;
      processed.push(result);
      if (result.action === 'awaiting_approval') break;
    }
    return Object.freeze({ processed: Object.freeze(processed), status: getStatus() });
  }

  function approveTask({ taskId, decidedBy, expiresAt, note = 'Owner approved execution.' }) {
    const task = tasks.get(taskId);
    if (!task) {
      throw new Error(`Unknown taskId: ${taskId}`);
    }
    if (task.autonomyLevel === AUTONOMY_LEVELS.NEVER_DELEGATED) {
      recordAudit('approval_denied', {
        workflowId: task.workflowId,
        taskId: task.taskId,
        roleId: task.roleId,
        autonomyLevel: task.autonomyLevel,
        detail: 'Level 3 tasks cannot be approved.'
      });
      persist();
      throw new Error('Level 3 (never-delegated) task cannot be approved');
    }
    if (task.status !== 'WAITING_FOR_APPROVAL') {
      throw new Error(`Task ${taskId} is not awaiting approval (current status: ${task.status})`);
    }
    const ts = now();
    const expectedScopeDigest = scopeDigests.get(task.taskId);
    const approval = parseApprovalRecord({
      schemaVersion: 1,
      approvalId: `appr-${task.taskId}`.slice(0, 64),
      taskId: task.taskId,
      decision: 'APPROVED',
      decidedBy,
      scopeDigest: expectedScopeDigest,
      decidedAt: ts,
      expiresAt: expiresAt || defaultExpiresAt(ts),
      note
    });
    const verification = verifyApprovalForTask(approval, task, { expectedScopeDigest, now: ts });
    if (!verification.valid) {
      throw new Error(`Approval verification failed: ${verification.reason}`);
    }
    approvals.set(task.taskId, approval);
    recordAudit('approval_granted', {
      workflowId: task.workflowId,
      taskId: task.taskId,
      roleId: task.roleId,
      autonomyLevel: task.autonomyLevel,
      detail: `Owner approval ${approval.approvalId} attached (${note})`
    });
    persist();
    return Object.freeze({ approved: true, task, approval });
  }

  function rejectTask({ taskId, decidedBy, expiresAt, note = 'Owner rejected execution.' }) {
    const task = tasks.get(taskId);
    if (!task) {
      throw new Error(`Unknown taskId: ${taskId}`);
    }
    if (task.status !== 'WAITING_FOR_APPROVAL') {
      throw new Error(`Task ${taskId} is not awaiting approval (current status: ${task.status})`);
    }
    const ts = now();
    const approval = parseApprovalRecord({
      schemaVersion: 1,
      approvalId: `rejt-${task.taskId}`.slice(0, 64),
      taskId: task.taskId,
      decision: 'DENIED',
      decidedBy,
      scopeDigest: scopeDigests.get(task.taskId),
      decidedAt: ts,
      expiresAt: expiresAt || defaultExpiresAt(ts),
      note
    });
    const cancelled = setTask(transitionTaskStatus(task, 'CANCELLED', { now: ts }));
    approvals.set(task.taskId, approval);
    recordAudit('approval_rejected', {
      workflowId: task.workflowId,
      taskId: task.taskId,
      roleId: task.roleId,
      autonomyLevel: task.autonomyLevel,
      detail: `Owner rejected task (${note})`
    });
    persist();
    return Object.freeze({ rejected: true, task: cancelled, approval });
  }

  function setWorkflowState(workflowId, nextState, eventType) {
    const wf = workflows.get(workflowId);
    if (!wf) throw new Error(`Unknown workflowId: ${workflowId}`);
    const updated = { ...wf, status: nextState, updatedAt: now() };
    workflows.set(workflowId, updated);
    recordAudit(eventType, { workflowId, detail: `Workflow set to ${nextState}` });
    persist();
    return Object.freeze(updated);
  }

  function pauseWorkflow(workflowId) {
    return setWorkflowState(workflowId, 'paused', 'workflow_paused');
  }

  function resumeWorkflow(workflowId) {
    const wf = workflows.get(workflowId);
    if (!wf) throw new Error(`Unknown workflowId: ${workflowId}`);
    if (wf.status === 'cancelled') {
      throw new Error(`Cancelled workflow ${workflowId} cannot be resumed`);
    }
    return setWorkflowState(workflowId, 'active', 'workflow_resumed');
  }

  function cancelWorkflow(workflowId) {
    const wf = setWorkflowState(workflowId, 'cancelled', 'workflow_cancelled');
    const ts = now();
    for (const taskId of wf.taskIds) {
      const task = tasks.get(taskId);
      if (task && !['COMPLETED', 'CANCELLED'].includes(task.status)) {
        setTask(transitionTaskStatus(task, 'CANCELLED', { now: ts }));
      }
    }
    persist();
    return wf;
  }

  function getStatus() {
    const countsByStatus = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0]));
    const awaitingApproval = [];
    for (const task of tasks.values()) {
      countsByStatus[task.status] = (countsByStatus[task.status] || 0) + 1;
      if (task.status === 'WAITING_FOR_APPROVAL') {
        awaitingApproval.push(Object.freeze({
          taskId: task.taskId,
          workflowId: task.workflowId,
          roleId: task.roleId,
          scopeDigest: scopeDigests.get(task.taskId) || null,
          hasApproval: approvals.has(task.taskId)
        }));
      }
    }
    return Object.freeze({
      countsByStatus: Object.freeze(countsByStatus),
      workflows: Object.freeze([...workflows.values()].map((wf) => Object.freeze({ ...wf, taskIds: Object.freeze([...wf.taskIds]) }))),
      tasks: Object.freeze([...tasks.values()]),
      awaitingApproval: Object.freeze(awaitingApproval),
      failures: Object.freeze([...failures]),
      outputs: Object.freeze(Object.fromEntries(outputs.entries())),
      auditLog: Object.freeze([...auditLog])
    });
  }

  return Object.freeze({
    enqueueWorkflow,
    runNext,
    runUntilBlocked,
    approveTask,
    rejectTask,
    pauseWorkflow,
    resumeWorkflow,
    cancelWorkflow,
    getStatus
  });
}
