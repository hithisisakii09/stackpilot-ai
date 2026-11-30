# Phase 24 Safe Autonomy Implementation Plan

**Goal:** Add CI-gated auto-merge requests for the six agent PR workflows, explicit allowlisted YouTube visibility, and a disabled-by-default three-touch outreach sender without weakening existing launch, budget, affiliate, or secret boundaries.

**Architecture:** Keep workflow PR creation on unique agent branches and ask GitHub to arm squash auto-merge only after obtaining the created or existing PR URL. Preserve GitHub-required status checks as the merge gate. Keep YouTube's module default private while making scheduled workflow publication explicit and public. Implement outreach eligibility as a pure validated state machine and isolate native-fetch Resend calls behind a double opt-in; Agent 4 remains draft-only unless every live gate and verified official address is present.

**Tech Stack:** Node.js 22.23.4, built-in `node:test`, GitHub Actions, native `fetch`; no new npm dependencies.

**Spec:** User-provided Phase 24 request in the conversation attachment.

## Global Constraints

- Monthly/delegated spend remain ₹0; affiliate activation stays false and affiliate URLs stay null for all 20 products.
- No agent writes directly to `main`; generated changes use unique `agent/<name>-<date>-<run-id>` branches and PRs.
- Auto-merge is only armed with GitHub `--auto --squash --delete-branch`; actual merge is gated by repository-required green checks.
- YouTube module defaults to `private`; only workflow configuration explicitly opts scheduled publishing into `public`.
- Outreach is disabled unless the CLI flag, explicit env flag, API key, eligible cadence record, and verified official email all pass.
- `package.json`, `package-lock.json`, SQL migrations 0001–0011, and publication/budget policy are not changed.
- All six agent workflows retain Node 22.23.4, scoped `contents: write` / `pull-requests: write`, and unique run-ID branch names.

## Files and Interfaces

- `src/platform/agents/outreach-cadence.mjs`: strict plain-data/date validation, frozen constants, and pure eligibility result.
- `src/platform/agents/email-sender.mjs`: Resend-only HTTPS sender with double gate, fixed sender/opt-out, sanitized result, and injected fetch for tests.
- `src/platform/agents/youtube-shorts.mjs`, `scripts/agent-youtube-shorts.mjs`: strict allowlist and default-private privacy selection passed through to upload.
- `scripts/agent-vendor-outreach.mjs`, `.github/workflows/agent-vendor-outreach.yml`: opt-in send path that keeps current drafting behavior and requires a verified official contact address.
- Six `.github/workflows/agent-*.yml` files named in the request: capture PR URL for new/existing PRs and arm auto-merge.
- `src/lib/local-control-plane-export.mjs`: reject new private modules and environment markers from static output.
- `tests/phase-24-safe-autonomy.test.mjs`: workflow, privacy, cadence, email sender, and static export behavior.
- `docs/superpowers/plans/2026-11-30-phase-24-safe-autonomy.md`: this plan.

## Tasks (TDD)

1. Add focused failing tests for six workflow auto-merge/no-main-push contracts, YouTube privacy defaults/allowlist, cadence eligibility and malformed objects, sender double-gate/SSRF/scrubbing/opt-out, and static-export markers. Run the focused test and record the expected RED.
2. Implement the pure cadence module and sender module with strict inputs, fixed Resend endpoint, native-fetch injection, and no network on all invalid or disabled paths. Run focused tests to GREEN.
3. Thread privacy status through CLI/module, default it to private, reject invalid values, and configure the workflow's scheduled public value plus manual choice. Run focused tests to GREEN.
4. Add Agent 4 live send wiring that cannot alter draft-only behavior, requires `--send-live`, both env gates/key, cadence eligibility, and a verified official contact email; preserve portal-only status when email is absent.
5. Update all six PR workflows to capture PR URLs and arm auto-merge safely. Keep branch naming and permissions; ensure a disabled repository auto-merge setting is handled without hiding unrelated failures where feasible.
6. Extend static export denylist and run focused tests, then review the full diff for permissions, secrets, endpoint allowlists, untrusted workflow input interpolation, publication behavior, and direct main pushes.
7. Run `npm.cmd test`, build/package validation with exact commit SHA, migration integrity, dependency/package diffs, and full workflow/static review. Commit/push only the Phase 24 branch and open a PR to main; leave it unmerged pending explicitly authorized release gates and exact-SHA CI.

## Risks and Release Gates

- GitHub `gh pr merge --auto` can arm auto-merge only when repository settings and required checks permit; workflow code cannot configure branch protection. Do not treat command success as proof of green CI.
- User-provided `workflow_dispatch` values must not be interpolated into shell source; pass inputs through environment variables.
- Live outreach must make zero network calls for missing approval, key, contact address, stop state, malformed payload, cooldown, or exhausted touches.
- Existing dataset has no verified contactEmail field; sender tests use synthetic verified records, and production remains unable to send until verified official contact data is added through its own review path.
- Scheduled YouTube `public` visibility is an externally visible side effect explicitly requested here; the code default remains private and any invalid visibility fails closed.
- Do not merge, unlock hosting, promote the site, activate affiliates, add spend, or modify migrations/dependency manifests.
