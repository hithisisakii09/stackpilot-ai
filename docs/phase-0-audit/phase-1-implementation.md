# Phase 1 Implementation — Central Workflow Contracts Runtime

**Status:** Pure contract & gate runtime implemented (PR targeting `main`).  
**Scope boundary:** Zero live workflow changes. `.github/workflows/agent-ops.yml`, `agent-youtube-shorts.yml` (Agent 3B), and `agent-vendor-outreach.yml` (Agent 4) gates remain **untouched**, and all **41** roles in `src/platform/agents/roles.mjs` remain `enabled: false` (`disabled-no-handler`).

## Implemented modules & tests
- [workflow-contracts.mjs](../../src/platform/orchestration/workflow-contracts.mjs) — Pure, immutable, fail-closed implementation of [workflow-contracts.md](workflow-contracts.md):
  - `resolveAutonomyLevel()` — 3-tier autonomy boundary (Level `1` Autonomous / Level `2` Owner Approval Required / Level `3` Never Delegated; unknown actions fail closed to Level `3`).
  - `computeIdempotencyKey()`, `computeScopeDigest()`, `parseWorkflowTask()`, `transitionTaskStatus()`, `createInMemoryTaskLedger()` — Canonical task envelope validated against the **41-role** registry (`createAgentRegistry()`), strict state transitions, transient-only retries (`maxAttempts <= 3`), secret redaction via `redactSecrets()`, and idempotency deduplication.
  - `parseApprovalRecord()`, `verifyApprovalForTask()` — Owner-only (`decidedBy === 'owner'`), non-expired, exact `taskId` + `scopeDigest` binding required for any Level `2` transition to `RUNNING`.
  - `parseBlockedSourceItem()`, `resolveBlockedSourceItem()`, `buildBlockedSourceQueueItems()` — Agent 1 HTTP `401`/`403` (`blocked_by_bot_protection`) review queue preserving `priorCheckedAt` and allowing only explicit human-attributed resolutions (`confirmed_unchanged`, `updated_facts`, `replaced_url`, `retired_claim`).
  - `summarizeRevenueEvents()` — Strictly separates `outboundClicks`, `estimatedValueMinorByCurrency`, `pendingCommissionsMinorByCurrency`, and `clearedRevenueMinorByCurrency` (settled payments with `externalStatementRef` and `settlementDate` only).
  - `loadPhase1PolicyStatus()` — Non-mutating loader documenting the historical mismatch between `config/operating-policy.json` (`affiliateActivationApproved: false`) and `src/data/affiliate-programs.json` (`cloudways` active via `src/lib/outbound-links.mjs`) via discrepancy code `policy-vs-affiliate-programs-mismatch`.
- [phase-1-workflow-contracts.test.mjs](../../tests/phase-1-workflow-contracts.test.mjs) — Covers every contract, fail-closed rejection, secret redaction, 41-role invariance, blocked-source preservation, cleared-only revenue integrity, and the policy vs. `affiliate-programs.json` mismatch note.

## Policy mismatch note (documented, not auto-mutated)
`config/operating-policy.json` retains `affiliateActivationApproved: false` (historical pre-launch lock checked by existing safety tests), while `src/data/affiliate-programs.json` (read through `src/lib/outbound-links.mjs`) is the sole runtime source of truth for `/go/<slug>` redirects and currently activates `cloudways`. `loadPhase1PolicyStatus()` surfaces this explicitly without auto-activating any new affiliate program or mutating either file.

## Still gated for future owner authorization
- Wiring Phase 1 contracts into live GitHub Actions workflows or Cloudflare Workers runtime.
- Enabling any of the 41 logical roles (requires real handlers + identity service + independent owner approval queue).
- Phase 0 owner decisions: Agent 3B `public` vs. `unlisted`/`private`, confirming `vars.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND`, auto-merge rules, legacy Netlify preview probe in `agent-ops.yml`, and Cloudflare deployment trigger settings.
