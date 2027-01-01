import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentRegistry } from '../src/platform/agents/registry.mjs';
import { AUTONOMY_LEVELS } from '../src/platform/orchestration/workflow-contracts.mjs';
import { createHandlerRegistry } from '../src/platform/orchestration/handler-registry.mjs';
import { createFileStore } from '../src/platform/orchestration/file-store.mjs';
import { createOrchestrator } from '../src/platform/orchestration/orchestrator-runtime.mjs';

function makeClock(start = '2027-01-01T10:00:00.000Z') {
  let ms = Date.parse(start);
  return () => {
    const iso = new Date(ms).toISOString();
    ms += 1000;
    return iso;
  };
}

function registerThreeStepHandlers(handlerRegistry, counters = { step1: 0, step2: 0, step3: 0 }) {
  handlerRegistry.registerHandler('pricing-intelligence-agent', {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    validateInput: (inp) => Boolean(inp && typeof inp.target === 'string'),
    validateOutput: (out) => Boolean(out && typeof out.summary === 'string'),
    handler: ({ input }) => {
      counters.step1 += 1;
      return { stage: 'analyze', summary: `Analyzed ${input.target}` };
    }
  });
  handlerRegistry.registerHandler('editorial-agent', {
    autonomyLevel: AUTONOMY_LEVELS.OWNER_APPROVAL_REQUIRED,
    validateInput: (inp) => Boolean(inp && typeof inp.report === 'string'),
    validateOutput: (out) => Boolean(out && out.delivered === false && typeof out.artifact === 'string'),
    handler: ({ input }) => {
      counters.step2 += 1;
      return { stage: 'deliver', delivered: false, artifact: `dry-run:${input.report}` };
    }
  });
  handlerRegistry.registerHandler('documentation-agent', {
    autonomyLevel: AUTONOMY_LEVELS.AUTONOMOUS,
    validateInput: (inp) => Boolean(inp && typeof inp.workflowId === 'string'),
    validateOutput: (out) => Boolean(out && out.archived === true),
    handler: ({ input }) => {
      counters.step3 += 1;
      return { stage: 'archive', workflowId: input.workflowId, archived: true };
    }
  });
  return counters;
}

test('full 3-step workflow runs Level 1, pauses Level 2, approves as owner, and completes with ordered audit log', () => {
  const hr = createHandlerRegistry();
  const counters = registerThreeStepHandlers(hr);
  const clock = makeClock();
  const orch = createOrchestrator({ handlerRegistry: hr, clock });

  orch.enqueueWorkflow({
    workflowId: 'agency-audit',
    steps: [
      { taskId: 'step-1', roleId: 'pricing-intelligence-agent', autonomyLevel: 1, input: { target: 'HubSpot vs Pipedrive' } },
      { taskId: 'step-2', roleId: 'editorial-agent', autonomyLevel: 2, input: { report: 'audit-q1' } },
      { taskId: 'step-3', roleId: 'documentation-agent', autonomyLevel: 1, input: { workflowId: 'agency-audit' } }
    ]
  });

  const firstRun = orch.runUntilBlocked();
  assert.equal(firstRun.status.countsByStatus.COMPLETED, 1);
  assert.equal(firstRun.status.countsByStatus.WAITING_FOR_APPROVAL, 1);
  assert.equal(firstRun.status.countsByStatus.QUEUED, 1);
  assert.deepEqual(counters, { step1: 1, step2: 0, step3: 0 });
  assert.equal(firstRun.status.awaitingApproval[0].taskId, 'step-2');

  orch.approveTask({ taskId: 'step-2', decidedBy: 'owner', note: 'Approved dry-run delivery.' });
  const secondRun = orch.runUntilBlocked();
  assert.equal(secondRun.status.countsByStatus.COMPLETED, 3);
  assert.equal(secondRun.status.countsByStatus.WAITING_FOR_APPROVAL, 0);
  assert.equal(secondRun.status.failures.length, 0);
  assert.deepEqual(counters, { step1: 1, step2: 1, step3: 1 });

  const eventTypes = secondRun.status.auditLog.map((e) => e.eventType);
  assert.ok(eventTypes.indexOf('task_completed') < eventTypes.indexOf('awaiting_approval'));
  assert.ok(eventTypes.indexOf('awaiting_approval') < eventTypes.indexOf('approval_granted'));
  assert.ok(eventTypes.indexOf('approval_granted') < eventTypes.lastIndexOf('task_completed'));
  assert.deepEqual(secondRun.status.auditLog.map((e) => e.seq), secondRun.status.auditLog.map((_, i) => i + 1));
});

test('non-owner and expired approvals are rejected', () => {
  const hr = createHandlerRegistry();
  registerThreeStepHandlers(hr);
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock('2027-01-01T10:00:00.000Z') });
  orch.enqueueWorkflow({
    workflowId: 'approval-guards',
    steps: [{ taskId: 'guarded-step', roleId: 'editorial-agent', autonomyLevel: 2, input: { report: 'r1' } }]
  });
  orch.runUntilBlocked();

  assert.throws(
    () => orch.approveTask({ taskId: 'guarded-step', decidedBy: 'agent', note: 'self-approve' }),
    /Only owner/
  );
  assert.throws(
    () => orch.approveTask({ taskId: 'guarded-step', decidedBy: 'owner', expiresAt: '2026-12-31T00:00:00.000Z' }),
    /Invalid platform contract/
  );
  assert.equal(orch.getStatus().countsByStatus.WAITING_FOR_APPROVAL, 1);
});

test('Level 3 action is strictly denied even with owner approval attempt', () => {
  const hr = createHandlerRegistry();
  let called = false;
  hr.registerHandler('vendor-research-agent', {
    autonomyLevel: AUTONOMY_LEVELS.NEVER_DELEGATED,
    validateInput: () => true,
    validateOutput: () => true,
    handler: () => { called = true; return { done: true }; }
  });
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });
  orch.enqueueWorkflow({
    workflowId: 'level-3-wf',
    steps: [{ taskId: 'spend-step', roleId: 'vendor-research-agent', action: 'spend-money', input: { amount: 100 } }]
  });
  orch.runUntilBlocked();

  assert.equal(called, false);
  assert.equal(orch.getStatus().countsByStatus.CANCELLED, 1);
  assert.equal(orch.getStatus().failures[0].code, 'level-3-denied');
  assert.throws(
    () => orch.approveTask({ taskId: 'spend-step', decidedBy: 'owner' }),
    /Level 3/
  );
  assert.equal(called, false);
});

test('unregistered role fails closed and cannot execute', () => {
  const hr = createHandlerRegistry();
  assert.throws(() => hr.registerHandler('nonexistent-role', {
    autonomyLevel: 1,
    validateInput: () => true,
    validateOutput: () => true,
    handler: () => ({ ok: 'x' })
  }), /Unknown roleId/);
  assert.throws(() => hr.registerHandler('qa-agent', {
    autonomyLevel: 1,
    validateOutput: () => true,
    handler: () => ({ ok: 'x' })
  }), /validateInput/);
  assert.throws(() => hr.registerHandler('qa-agent', {
    autonomyLevel: 99,
    validateInput: () => true,
    validateOutput: () => true,
    handler: () => ({ ok: 'x' })
  }), /Invalid platform contract/);

  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });
  orch.enqueueWorkflow({
    workflowId: 'unreg-wf',
    steps: [{ taskId: 'unreg-step', roleId: 'qa-agent', autonomyLevel: 1, input: {} }]
  });
  const run = orch.runUntilBlocked();
  assert.equal(run.processed[0].action, 'failed');
  assert.equal(run.status.failures[0].code, 'unregistered-handler');
  assert.equal(run.status.countsByStatus.COMPLETED, 0);
});

test('duplicate idempotencyKey never executes handler twice', () => {
  const hr = createHandlerRegistry();
  const counters = registerThreeStepHandlers(hr);
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });
  const step = {
    taskId: 'idem-step-1',
    roleId: 'pricing-intelligence-agent',
    autonomyLevel: 1,
    windowBucket: '2027-01-01',
    input: { target: 'Semrush vs Ahrefs' }
  };

  const first = orch.enqueueWorkflow({ workflowId: 'idem-wf', steps: [step] });
  const second = orch.enqueueWorkflow({ workflowId: 'idem-wf', steps: [{ ...step, taskId: 'idem-step-2' }] });
  assert.equal(first.enqueued.length, 1);
  assert.equal(second.enqueued.length, 0);
  assert.equal(second.duplicates.length, 1);

  orch.runUntilBlocked();
  assert.equal(counters.step1, 1);
  assert.equal(orch.getStatus().countsByStatus.COMPLETED, 1);
});

test('invalid handler output (including bare { ok: true }) fails validation and never marks completed', () => {
  const hr = createHandlerRegistry();
  hr.registerHandler('qa-agent', {
    autonomyLevel: 1,
    validateInput: () => true,
    validateOutput: (out) => Boolean(out && typeof out.report === 'string'),
    handler: () => ({ ok: true })
  });
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });
  orch.enqueueWorkflow({
    workflowId: 'bad-output-wf',
    steps: [{ taskId: 'bad-out-1', roleId: 'qa-agent', autonomyLevel: 1, input: {} }]
  });
  const run = orch.runUntilBlocked();
  assert.equal(run.status.countsByStatus.COMPLETED, 0);
  assert.equal(run.status.countsByStatus.FAILED, 1);
  assert.equal(run.status.failures[0].code, 'invalid-output');
});

test('transient error retries up to maxAttempts then lands in failure queue with secrets redacted', () => {
  const hr = createHandlerRegistry();
  let calls = 0;
  hr.registerHandler('market-research-agent', {
    autonomyLevel: 1,
    validateInput: () => true,
    validateOutput: () => true,
    handler: () => {
      calls += 1;
      const err = new Error('Upstream 429 using Bearer sk-supersecret1234567890');
      err.retryable = true;
      err.code = 'upstream-rate-limit';
      throw err;
    }
  });
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });
  orch.enqueueWorkflow({
    workflowId: 'retry-wf',
    steps: [{ taskId: 'retry-step', roleId: 'market-research-agent', autonomyLevel: 1, maxAttempts: 3, input: {} }]
  });
  const run = orch.runUntilBlocked();
  assert.equal(calls, 3);
  assert.equal(run.status.countsByStatus.FAILED, 1);
  assert.equal(run.status.failures.length, 1);
  assert.equal(run.status.failures[0].attempts, 3);
  assert.equal(run.status.failures[0].message.includes('sk-supersecret1234567890'), false);
  assert.match(run.status.failures[0].message, /REDACTED/i);
});

test('pauseWorkflow blocks execution until resumeWorkflow', () => {
  const hr = createHandlerRegistry();
  const counters = registerThreeStepHandlers(hr);
  const orch = createOrchestrator({ handlerRegistry: hr, clock: makeClock() });
  orch.enqueueWorkflow({
    workflowId: 'pausable-wf',
    steps: [{ taskId: 'pause-step', roleId: 'pricing-intelligence-agent', autonomyLevel: 1, input: { target: 'Kinsta' } }]
  });
  orch.pauseWorkflow('pausable-wf');
  const blocked = orch.runUntilBlocked();
  assert.equal(blocked.processed.length, 0);
  assert.equal(counters.step1, 0);

  orch.resumeWorkflow('pausable-wf');
  const resumed = orch.runUntilBlocked();
  assert.equal(resumed.processed.length, 1);
  assert.equal(counters.step1, 1);
  assert.equal(resumed.status.countsByStatus.COMPLETED, 1);
});

test('file-store round-trip persists orchestrator state cleanly across instances', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stackpilot-orch-store-'));
  try {
    const filePath = join(dir, 'state.json');
    const store = createFileStore({ filePath });
    const hr = createHandlerRegistry();
    registerThreeStepHandlers(hr);

    const first = createOrchestrator({ handlerRegistry: hr, clock: makeClock(), store });
    first.enqueueWorkflow({
      workflowId: 'persist-wf',
      steps: [
        { taskId: 'p-step-1', roleId: 'pricing-intelligence-agent', autonomyLevel: 1, input: { target: 'CRM' } },
        { taskId: 'p-step-2', roleId: 'editorial-agent', autonomyLevel: 2, input: { report: 'persist-r1' } }
      ]
    });
    first.runUntilBlocked();

    // New orchestrator instance hydrated purely from file store
    const second = createOrchestrator({ handlerRegistry: hr, clock: makeClock('2027-01-01T11:00:00.000Z'), store });
    assert.equal(second.getStatus().countsByStatus.COMPLETED, 1);
    assert.equal(second.getStatus().countsByStatus.WAITING_FOR_APPROVAL, 1);

    second.approveTask({ taskId: 'p-step-2', decidedBy: 'owner', note: 'Approved after reload.' });
    const done = second.runUntilBlocked();
    assert.equal(done.status.countsByStatus.COMPLETED, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('all 41 static roles remain disabled-no-handler', () => {
  const staticRegistry = createAgentRegistry();
  const roles = staticRegistry.list();
  assert.equal(roles.length, 41);
  assert.ok(roles.every((r) => r.enabled === false && r.status === 'disabled-no-handler' && r.costINR === 0));
});
