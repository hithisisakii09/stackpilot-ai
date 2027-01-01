# Phase 0 Audit — Platform Inventory & Role Verdict

**Audit date:** 2027-01-01  
**Branch baseline:** `origin/main` at `18b1c62`  
**Scope:** Read-only verification of `src/platform/agents/roles.mjs`, `src/platform/agents/registry.mjs`, `src/platform/orchestration/role-dispatch.mjs`, `src/platform/permissions/evaluate.mjs`, `docs/platform-foundation/`, and agent-to-test mapping.

---

## 1. Exact Role Count Verdict: **41 Unique Roles** (not 40)

Verified programmatically by importing `DEFAULT_AGENT_DEFINITIONS` from `src/platform/agents/roles.mjs` and corroborated by `tests/platform-registry.test.mjs`:

- **Total definitions:** `41`
- **Unique role IDs:** `41`
- **Divisions (`group`):** `7`
- **Non-executing preparation pipelines:** `3` (`research`, `analysis`, `engineering`)
- **Status of every role:** `enabled: false`, `status: 'disabled-no-handler'`, `costINR: 0`, `schemaVersion: 1`, `version: 1`, `inputContract: 'task-input-v1'`, `outputContract: 'artifact-v1'`

| Division (`group`) | Pipeline | Count | Role IDs |
| --- | --- | --- | --- |
| `executive` | `analysis` | 4 | `chief-orchestration-agent`, `business-strategy-agent`, `business-performance-agent`, `planning-and-prioritization-agent` |
| `market` | `research` | 6 | `market-research-agent`, `market-trend-agent`, `seasonal-intelligence-agent`, `competitor-intelligence-agent`, `opportunity-discovery-agent`, `market-scoring-agent` |
| `product` | `research` | 6 | `product-discovery-agent`, `product-verification-agent`, `pricing-intelligence-agent`, `product-comparison-agent`, `product-suitability-agent`, `evidence-collection-agent` |
| `customer` | `analysis` | 4 | `customer-research-agent`, `customer-requirement-analysis-agent`, `customer-segmentation-agent`, `recommendation-optimization-agent` |
| `growth` | `analysis` | 6 | `seo-research-agent`, `keyword-intelligence-agent`, `content-strategy-agent`, `editorial-agent`, `content-quality-agent`, `content-refresh-agent` |
| `revenue` | `research` | 6 | `brand-discovery-agent`, `vendor-research-agent`, `partnership-preparation-agent`, `commission-intelligence-agent`, `affiliate-research-agent`, `revenue-forecasting-agent` |
| `engineering` | `engineering` | 9 | `software-architect-agent`, `development-agent`, `code-review-agent`, `qa-agent`, `security-agent`, `devops-agent`, `documentation-agent`, `technical-debt-agent`, `continuous-improvement-agent` |
| **Total** | | **41** | |

*(Note: `4 + 6 + 6 + 4 + 6 + 6 + 9 = 41`. Any prior reference to "40 roles" is an off-by-one discrepancy.)*

---

## 2. Registry Immutability & Enabling Controls (`src/platform/agents/registry.mjs`)

`createAgentRegistry()` strictly enforces:
- Every role must have `schemaVersion === 1`, `enabled === false`, `status === 'disabled-no-handler'`, `costINR === 0`, `inputContract === 'task-input-v1'`, and `outputContract === 'artifact-v1'`.
- Every capability must classify as `'allowed'` via `classifyAction()` in `src/platform/contracts/actions.mjs` (no `human_approval`, `legal_review`, or `prohibited` action can be attached to a role).
- `configure(id, patch)` only accepts `tools`, `capabilities`, `limits`, and `enabled` — and can **only narrow** scopes/limits (never escalate, and enabling throws `Invalid`).
- `register(definition)` accepts only known preparation actions/tools and rejects duplicates, Proxy objects, getters, sparse arrays, and nonzero costs.
- Output objects and arrays are deeply frozen (`Object.freeze`).

---

## 3. Role Dispatch Reality (`src/platform/orchestration/role-dispatch.mjs`)

`role-dispatch.mjs` does **not** route any role to a real business handler:

| Role pipeline | Mapped dispatch pipeline | Mapped handler ID | Actual implementation (`handler-worker.mjs`) |
| --- | --- | --- | --- |
| `research` | `research-intake` | `research-local-draft` | Synthetic fixture (`expectedOutput` from `dag.mjs`) |
| `analysis` | `analysis-editorial-proposal` | `analysis-local-draft` | Synthetic fixture (`expectedOutput` from `dag.mjs`) |
| `engineering` | `engineering-verification` | `engineering-local-draft` | Synthetic fixture (`expectedOutput` from `dag.mjs`) |

- `resolveRoleDispatch({ roleId, allowInDisposableScope })` throws unless `allowInDisposableScope === true`.
- Returned descriptors hardcode `enabled: false` and `costInr: 0`.
- **Missing:** Real business handlers for all 41 logical roles (the 6 live GitHub Actions agent scripts live separately in `scripts/agent-*.mjs` and `src/platform/agents/*.mjs`, outside `role-dispatch.mjs`).

---

## 4. Permission Boundary (`src/platform/permissions/evaluate.mjs`)

Confirmed **fail-closed (`DENY`)**:
- `evaluateAction()` **unconditionally** returns:
  - `decision: 'DENY'`
  - `permittedImmediately: false`
  - `identityAuthenticated: false`
  - `canPublish: false`, `canMonetize: false`, `canSpend: false`
- Always appends `'identity-service-unavailable'` to `reasons`.
- Additionally checks and records: `invalid-request`, `organization-mismatch`, `action-resource-mismatch`, `scope-mismatch`, `agent-cannot-approve` (blocking agents from `approve-claim` / `decide-approval`), and `action-prohibited`.
- Advisory flag `requiresApprovalQueue` is `true` only for `human_approval` and `legal_review` tiers (and `false` for `prohibited` actions like `spend-money` and `unlock-publishing`).

### Prerequisites before enabling any real role in Phase 1+
1. **Verified identity & session layer** replacing the unauthenticated claim stub (`identity-service-unavailable`).
2. **Real durable persistence** (SQLite/Postgres migrations `0001`–`0011` exist under `src/platform/persistence/` for local foundation, not yet wired to production Cloudflare runtime).
3. **Scoped handler registration** mapping specific approved `roleId`s to real, side-effect-bounded handlers with validated input/output schemas and zero-budget limits.
4. **Independent owner approval queue** supporting `pending_owner_review` → explicit signed human decision for all Level 2 actions.
5. **Kill switch & per-workflow idempotency** ensuring duplicate triggers or transient retries never double-publish or double-send.
6. **Fresh explicit owner authorization** per role and per external capability (none granted by Phase 0).

---

## 5. Existing Live Agent Handlers & Test Mapping

Unlike the 41 disabled logical roles in `roles.mjs`, **6 standalone agent pipelines** currently run in GitHub Actions:

| Agent | Workflow | Script entrypoint | Module | Unit test file |
| --- | --- | --- | --- | --- |
| Agent 1 | `.github/workflows/agent-research-monitor.yml` | `scripts/agent-research-monitor.mjs` | `src/platform/agents/research-monitor.mjs` | `tests/platform-agent-research-monitor.test.mjs` |
| Agent 2 | `.github/workflows/agent-seo-builder.yml` | `scripts/agent-seo-builder.mjs` | `src/platform/agents/seo-content-builder.mjs` | `tests/platform-agent-seo-builder.test.mjs` |
| Agent 3 | `.github/workflows/agent-traffic-distribution.yml` | `scripts/agent-traffic-distribution.mjs` | `src/platform/agents/traffic-distribution.mjs` | `tests/platform-agent-traffic-distribution.test.mjs` |
| Agent 3B | `.github/workflows/agent-youtube-shorts.yml` | `scripts/agent-youtube-shorts.mjs` | `src/platform/agents/youtube-shorts.mjs` | `tests/platform-agent-youtube-shorts.test.mjs` |
| Agent 4 | `.github/workflows/agent-vendor-outreach.yml` | `scripts/agent-vendor-outreach.mjs` | `src/platform/agents/vendor-outreach.mjs`, `email-sender.mjs`, `outreach-cadence.mjs` | `tests/platform-agent-vendor-outreach.test.mjs` |
| Agent 5 | `.github/workflows/agent-ceo-briefing.yml` | `scripts/agent-ceo-briefing.mjs` | `src/platform/agents/ceo-briefing.mjs` | `tests/platform-agent-ceo-briefing.test.mjs` |

Supporting platform docs live under `docs/platform-foundation/`: `phase-1a-contracts.md` through `phase-5a-dynamic-comparison.md` plus `2026-11-15-phase-4c-pricing-projection-checkpoint.md`. All represent **local foundation/disposable-scope specs and persistence migrations (`0001`–`0011`)** — none are deployed as a live Cloudflare orchestrator today.
