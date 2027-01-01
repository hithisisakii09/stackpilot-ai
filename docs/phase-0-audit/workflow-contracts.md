# Phase 1 Specification — Central Workflow Contracts (Spec Only)

**Status:** Specification only (Phase 0). **Not implemented** in runtime code.  
**Budget constraint:** ₹0/month free tier; no paid orchestrators, queues, or external databases required by this contract.

---

## 1. Three-Tier Autonomy Boundary

Every workflow task MUST declare an explicit `autonomyLevel` matching the highest side effect it can cause:

| Level | Name | Permitted actions | Approval rule |
| --- | --- | --- | --- |
| **1** | **Autonomous** | Public vendor-doc research, internal analysis, lead scoring, drafting content/emails/distribution packs, internal reminders, unit/E2E tests & code review, internal scheduling & telemetry | May execute automatically inside zero-budget bounds; output stays internal or draft-only (`pending_owner_review`) |
| **2** | **Owner Approval Required** | Sending external emails (`send-brand-proposal`), customer report delivery, public publishing (live guides, YouTube `public` uploads, social posts), client-specific financial recommendations, accepting/modifying partner terms, PR merges to `main`, production deploys | MUST pause in `WAITING_FOR_APPROVAL` until a verified owner approval record (`approvalRef`) is attached |
| **3** | **Never Delegated** | Signing contracts, KYC/tax/legal attestations, payments/billing, any spending > ₹0 (`spend-money`), ownership/account credentials, privacy policy overrides, unlocking protected publishing gates (`unlock-publishing`) | **Hard DENY** for all agents and automated workflows; cannot enter approval queue for automated execution |

*(Maps onto `src/platform/contracts/actions.mjs`: `allowed` → Level 1, `human_approval` → Level 2, `legal_review` / `prohibited` → Level 3 unless explicitly reclassified by owner.)*

---

## 2. Canonical Task / Event / Approval Contract (JSON Schema Outline)

All Phase 1 orchestrated work items use a single deterministic envelope:

```json
{
  "schemaVersion": 1,
  "taskId": "task-2027-01-01-agent1-hubspot",
  "workflowId": "vendor-doc-refresh",
  "roleId": "pricing-intelligence-agent",
  "organizationId": "stackpilot-ai",
  "status": "QUEUED",
  "autonomyLevel": 1,
  "idempotencyKey": "sha256:64-hex-chars",
  "inputRef": "src/data/verified-vendor-facts.json#hubspot-vs-pipedrive",
  "outputRef": "artifacts/tasks/task-2027-01-01-agent1-hubspot.json",
  "attempts": 0,
  "maxAttempts": 3,
  "lastError": null,
  "approvalRef": null,
  "createdAt": "2027-01-01T02:30:00.000Z",
  "updatedAt": "2027-01-01T02:30:00.000Z",
  "completedAt": null
}
```

### Field rules
- `status`: enum `['QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL', 'BLOCKED', 'FAILED', 'COMPLETED', 'CANCELLED']` (matching `0001_platform_foundation.sql` `task_attempts` CHECK constraint).
- `autonomyLevel`: integer `1 | 2 | 3`. Level `3` tasks MUST fail closed immediately (`CANCELLED` / `DENY`) before execution.
- `idempotencyKey`: deterministic digest (`^[a-f0-9]{64}$` or `sha256:<64-hex>`) derived from `(workflowId, roleId, canonicalInputRef, windowBucket)`. Duplicate active/completed keys MUST return the prior record without re-executing external side effects.
- `attempts` / `maxAttempts`: integer `0 <= attempts <= maxAttempts <= 3`. Only transient errors (`timeout`, `429`, `5xx`) retry; permanent errors (`400`, validation failure, policy denial) stop immediately.
- `lastError`: `{ code: string, message: string, retryable: boolean, at: ISO-8601 } | null`. Must pass secret redaction before storage.
- `approvalRef`: **required non-null** before transitioning any Level `2` task from `WAITING_FOR_APPROVAL` → `RUNNING`. Must reference an immutable approval record:

```json
{
  "schemaVersion": 1,
  "approvalId": "appr-2027-01-01-001",
  "taskId": "task-2027-01-01-agent4-kinsta",
  "decision": "APPROVED",
  "decidedBy": "owner",
  "scopeDigest": "sha256:64-hex-chars",
  "decidedAt": "2027-01-01T09:00:00.000Z",
  "expiresAt": "2027-01-08T09:00:00.000Z",
  "note": "Approved initial single email to official partnership contact."
}
```

- `scopeDigest` MUST match the exact payload being executed (e.g., exact email recipient + body, or exact YouTube video metadata + `privacyStatus`). Any edit invalidates `approvalRef`.

---

## 3. Blocked-Source Evidence Review Queue (Agent 1 Bot-Protection)

When Agent 1 receives HTTP `401` or `403` (e.g., Cloudflare challenge or auth wall) from an official vendor documentation URL, it MUST:
1. Classify the fetch result as `status: 'blocked_by_bot_protection'` with `manualReviewRequired: true` (never `fetch_error`, never `unchanged`, never `verified`).
2. Preserve the previous `contentHash` and `lastCheckedAt` in `src/data/vendor-doc-fingerprints.json`.
3. Enqueue a review item following this contract (no scraping proxies or anti-bot bypasses permitted):

```json
{
  "schemaVersion": 1,
  "queueId": "blocked-cloudways-pricing-2027-01-01",
  "url": "https://www.cloudways.com/en/pricing.php",
  "productId": "cloudways",
  "errorCode": "blocked_by_bot_protection",
  "httpStatus": 403,
  "firstBlockedAt": "2026-12-28T02:30:00.000Z",
  "lastAttemptAt": "2027-01-01T02:30:00.000Z",
  "priorCheckedAt": "2026-11-27",
  "status": "awaiting_manual_review",
  "resolution": null,
  "manualVerifiedBy": null,
  "manualVerifiedAt": null
}
```

- **Allowed resolutions:**
  - `confirmed_unchanged` (owner manually checked official page in browser; updates checked date only with owner attestation).
  - `updated_facts` (owner supplied corrected excerpt + date).
  - `replaced_url` (swapped to an equivalent official public HTTP `200` documentation URL).
  - `retired_claim` (removed stale/unverifiable claim from snapshot).

---

## 4. Revenue Integrity Rule (Cleared Real Payments Only)

All Phase 1+ reporting, CEO briefings (Agent 5), and partner/revenue ledger records MUST strictly enforce:
- **Real revenue** = **cleared, settled payments** evidenced by an external affiliate network payout statement or bank/payment settlement record (`status: 'settled'`, non-null external statement reference, settlement date, currency, exact amount).
- **Estimates, clicks, impressions, pending commissions, and unapproved/pending affiliate partnerships MUST NEVER be summed into, displayed as, or reported as revenue.**
- Separate counters MUST be maintained:
  1. `estimatedValue` (hypothetical modeling only — never revenue)
  2. `outboundClicks` (redirect telemetry only — never conversions)
  3. `pendingCommissions` (network-reported, unconfirmed/reversible — not cleared)
  4. `clearedRevenue` (settled, external statement verified — the **only** revenue figure)
- No workflow may fabricate traffic, click, conversion, or commission figures when external telemetry is absent (`null` or `0` with explicit `"not connected"` status).
