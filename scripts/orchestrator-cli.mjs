#!/usr/bin/env node
/**
 * Internal zero-cost Orchestrator CLI (Phase 1B).
 * Strictly local dry-run handlers only — zero external API calls, zero emails,
 * zero YouTube uploads, zero production deploys, zero changes to the 41 static roles.
 *
 * Usage:
 *   node scripts/orchestrator-cli.mjs run-demo [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs run-agency-audit-demo [--json] [--state <path>]
 *   node scripts/orchestrator-cli.mjs score-prospect <file.json> [--json]
 *   node scripts/orchestrator-cli.mjs analyze-audit <subscriptions.json> [--json]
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

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] || 'status';
  const positional = [];
  const flags = { json: false, state: DEFAULT_STATE_FILE, by: '', note: '' };
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--json') flags.json = true;
    else if (token === '--state' && args[i + 1]) { flags.state = args[++i]; }
    else if (token === '--by' && args[i + 1]) { flags.by = args[++i]; }
    else if (token === '--note' && args[i + 1]) { flags.note = args[++i]; }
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

function isPhase2WorkflowState(store, command, targetId) {
  if (command === 'run-agency-audit-demo') return true;
  if (typeof targetId === 'string' && targetId.startsWith('phase2-')) return true;
  try {
    const raw = store.load();
    if (!raw || !Array.isArray(raw.tasks)) return false;
    return raw.tasks.some((t) => String(t.workflowId || '').startsWith('phase2-'));
  } catch {
    return false;
  }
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

  const store = createFileStore({ filePath: flags.state });
  const usePhase2 = isPhase2WorkflowState(store, command, positional[0]);
  const handlerRegistry = usePhase2 ? buildAgencyAuditRegistry() : buildDemoRegistry();
  const orchestrator = createOrchestrator({ handlerRegistry, store });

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
