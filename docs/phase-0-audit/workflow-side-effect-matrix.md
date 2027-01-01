# Phase 0 Audit — Workflow Side-Effect Matrix

**Audit date:** 2027-01-01  
**Branch baseline:** `origin/main` at `18b1c62`  
**Scope:** Read-only audit of every file in `.github/workflows/*.yml` and its backing script entrypoint. Zero workflow gates, secrets, variables, or schedules were modified in Phase 0.

> **Legend — Account-level values:** Any GitHub repository secret, variable, branch-protection rule, or auto-merge setting whose live value cannot be read from repository files is explicitly marked **`unverified (account-level)`**.

## Summary table (all 10 workflows)

| Workflow file | Trigger / Schedule (UTC) | Entrypoint | External side effects | Auto vs. Owner approval today |
| --- | --- | --- | --- | --- |
| `agent-research-monitor.yml` (Agent 1) | Daily `02:30` (`30 2 * * *`), `workflow_dispatch` | `scripts/agent-research-monitor.mjs --live --update-fingerprints` | Fetches official vendor URLs, optional Gemini/OpenAI API calls, pushes `agent/research-monitor-latest`, opens/updates PR, runs `gh pr merge --auto --squash --delete-branch` | **Auto PR**; merge gated by repo auto-merge / branch rules (`unverified (account-level)`) |
| `agent-seo-builder.yml` (Agent 2) | Mon/Wed/Fri `03:30` (`30 3 * * 1,3,5`), `workflow_dispatch` | `scripts/agent-seo-builder.mjs --live --write` | Optional Gemini/OpenAI API calls, appends buyer guide & syncs `public/sitemap.xml`, pushes `agent/seo-builder-latest`, opens/updates PR, attempts auto-merge | **Auto PR**; publishes live after PR merge |
| `agent-traffic-distribution.yml` (Agent 3) | Mon/Thu `05:00` (`0 5 * * 1,4`), `workflow_dispatch` (`slug`) | `scripts/agent-traffic-distribution.mjs --live --write` | Optional Gemini/OpenAI API calls, writes draft pack (`status: 'pending_owner_review'`), pushes `agent/traffic-distribution-latest`, opens/updates PR, attempts auto-merge | **Drafts only** in repo (no social posting); requires owner review before posting externally |
| `agent-youtube-shorts.yml` (Agent 3B) | Daily `06:00` (`0 6 * * *`), `workflow_dispatch` (`slug`, `privacy_status`) | `scripts/agent-youtube-shorts.mjs --live --write` | OAuth token refresh, live YouTube channel scan, **uploads YouTube Short (default `public`)**, optional Gemini/OpenAI API calls, pushes `agent/youtube-shorts-latest`, opens/updates PR, attempts auto-merge | **Publishes live directly to YouTube** before PR merge |
| `agent-vendor-outreach.yml` (Agent 4) | Tue `04:30` (`30 4 * * 2`), `workflow_dispatch` (`vendor`) | `scripts/agent-vendor-outreach.mjs --live --write --send-live` | Optional Gemini/OpenAI API calls, drafts outreach JSON, **conditional Resend email send** (gated off unless `vars.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND === 'true'`), pushes `agent/vendor-outreach-latest`, opens/updates PR, attempts auto-merge | **Drafts only by code default**; live email send state is `unverified (account-level)` |
| `agent-ceo-briefing.yml` (Agent 5) | Sun `03:30` (`30 3 * * 0`), `workflow_dispatch` | `scripts/agent-ceo-briefing.mjs --live --write` | Optional Gemini/OpenAI API calls, appends weekly briefing JSON, pushes `agent/ceo-briefing-latest`, opens/updates PR, attempts auto-merge | **Auto PR**; internal report only (no external messaging) |
| `ci.yml` | Push to `main`, PR to `main` | `npm test`, `npm audit --omit=dev --audit-level=high` | Read-only (`contents: read`); no deploys or external writes | Automatic CI gate |
| `browser-qa.yml` | PR to `main`, `workflow_dispatch` | `npm test`, `node scripts/browser-acceptance.mjs` | Read-only (`contents: read`); installs pinned Playwright/axe in runner, uploads 7-day screenshot artifact | Automatic CI gate |
| `agent-ops.yml` | PR to `main`, `workflow_dispatch` | `npm test`, `scripts/ops-report.mjs`, `scripts/operating-backlog.mjs`, `scripts/anonymous-preview-probe.mjs`, `scripts/create-private-preview-package.mjs` | Read-only (`contents: read`); probes 2 legacy preview routes, uploads 7-day ops artifact & 3-day preview package artifact | Automatic CI gate (legacy Netlify probe noted) |
| `ai-router-smoke.yml` | `workflow_dispatch` only | `scripts/ai-router-smoke.mjs --live` | Optional live Gemini/OpenAI API smoke calls (`contents: read`) | Manual owner dispatch only |

> **Deployment note:** Production hosting is Cloudflare Workers (`wrangler.jsonc`, serving `./dist` via `ASSETS` binding + `worker/index.mjs`). There is **no** Cloudflare deploy workflow in `.github/workflows/`; live deploys are triggered by Cloudflare Git integration (account-level config: `unverified (account-level)`).

---

## Detailed per-workflow audit

### 1. Agent 1 — `agent-research-monitor.yml`
- **Schedule:** `30 2 * * *` (daily 02:30 UTC) + `workflow_dispatch`.
- **Entrypoint:** `node scripts/agent-research-monitor.mjs --live --update-fingerprints --report-out /tmp/vendor-monitor-report.md`.
- **Permissions:** `contents: write`, `pull-requests: write`.
- **Inputs read:** `src/data/verified-vendor-facts.json`, `src/data/vendor-doc-fingerprints.json`, `src/data/extended-catalog.json`, `src/data/affiliate-programs.json`, official vendor HTTPS URLs.
- **Files modified by PR:** `src/data/vendor-doc-fingerprints.json`, `src/data/verified-vendor-facts.json`, `src/data/extended-catalog.json`, `public/sitemap.xml`, `src/data/affiliate-programs.json`.
- **External side effects:** Outbound HTTP `GET` to official vendor docs, optional Gemini/OpenAI analysis (`STACKPILOT_ALLOW_LIVE_AI: 'true'`), git push to `agent/research-monitor-latest`, PR create/update, `gh pr merge --auto --squash --delete-branch`.
- **Code-level safety gates:**
  - Strict official-domain HTTPS allowlist in `src/lib/verified-vendor-facts.mjs` (no tracking params, no credentials).
  - Runs `node --test tests/*.test.mjs`, `npm run build`, and `node scripts/release-preflight.mjs --json` before opening PR.
  - **Bot-protection / blocked URL behavior:** Verified in `src/platform/agents/research-monitor.mjs` (`L345–L365`, `L760–L766`): HTTP `401` or `403` responses are classified as `status: 'blocked_by_bot_protection'` with `manualReviewRequired: true` (distinct from `fetch_error`). Prior `contentHash` and `lastCheckedAt` are **preserved without overwriting** — blocked URLs are **never** marked verified or updated with a fresh date. They are surfaced under `## Blocked by Bot Protection (Manual Verification Required)` in the step summary / PR report.
- **Unverified account-level state:** `GH_AGENT_PAT`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, repo auto-merge setting, and `main` branch protection rules — all `unverified (account-level)`.

### 2. Agent 2 — `agent-seo-builder.yml`
- **Schedule:** `30 3 * * 1,3,5` (Mon/Wed/Fri 03:30 UTC) + `workflow_dispatch`.
- **Entrypoint:** `node scripts/agent-seo-builder.mjs --live --write --report-out /tmp/seo-builder-report.md`.
- **Permissions:** `contents: write`, `pull-requests: write`.
- **Inputs read:** `src/data/seo-topic-backlog.json`, `src/data/agent-buyer-guides.json`, `src/data/verified-vendor-facts.json`, `src/data/extended-catalog.json`.
- **Files modified by PR:** `src/data/agent-buyer-guides.json`, `src/data/seo-topic-backlog.json`, `public/sitemap.xml`.
- **External side effects:** Optional Gemini/OpenAI API calls, PR create/update on `agent/seo-builder-latest`, attempts auto-merge.
- **Code-level safety gates:**
  - `validateAgentBuyerGuides()` in `src/lib/agent-buyer-guides.mjs` enforces `>= 4` sections (max `6`), `>= 600` section-body words, `>= 3` allowlisted citations, no `generatedAt` key, and safe URLs.
  - Passes `{ lastmod: todayIso }` to `syncPublicSitemap()` so per-guide `<lastmod>` preserves `publishedAt`.
  - Runs `node --test tests/*.test.mjs`, `npm run build`, `node scripts/check-build.mjs`, `node scripts/release-preflight.mjs --json`.
- **Unverified account-level state:** `GH_AGENT_PAT`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, repo auto-merge setting — `unverified (account-level)`.

### 3. Agent 3 — `agent-traffic-distribution.yml`
- **Schedule:** `0 5 * * 1,4` (Mon/Thu 05:00 UTC) + `workflow_dispatch` (`slug`).
- **Entrypoint:** `node scripts/agent-traffic-distribution.mjs --live --write [--slug "$INPUT_SLUG"]`.
- **Permissions:** `contents: write`, `pull-requests: write`.
- **Inputs read:** `src/data/agent-buyer-guides.json`, `src/data/verified-vendor-facts.json`, `src/data/extended-catalog.json`, `src/data/agent-distribution-drafts.json`.
- **Files modified by PR:** `src/data/agent-distribution-drafts.json` (currently `6` packs, all `pending_owner_review`).
- **External side effects:** Optional Gemini/OpenAI API calls, PR create/update on `agent/traffic-distribution-latest`, attempts auto-merge. **Zero** external social-media posting occurs.
- **Code-level safety gates:**
  - `src/platform/agents/traffic-distribution.mjs` enforces `status === 'pending_owner_review'` and `ownerApprovalRequired === true` on every pack.
  - Validates drafts via `node scripts/validate.mjs`. Note: does not run full `npm test` or `npm run build` before PR creation (unlike Agents 1, 2, 4, 5).
- **Unverified account-level state:** `GH_AGENT_PAT`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, repo auto-merge setting — `unverified (account-level)`.

### 4. Agent 3B — `agent-youtube-shorts.yml`
- **Schedule:** `0 6 * * *` (daily 06:00 UTC) + `workflow_dispatch` (`slug`, `privacy_status`).
- **Entrypoint:** `node scripts/agent-youtube-shorts.mjs --live --write --report-out /tmp/youtube-shorts-report.md [--slug "$INPUT_SLUG"]`.
- **Permissions:** `contents: write`, `pull-requests: write`.
- **Inputs read:** `src/data/agent-buyer-guides.json`, `src/data/verified-vendor-facts.json`, `src/data/extended-catalog.json`, `src/data/agent-youtube-shorts.json` (currently `15` uploads: `13 public`, `2 private`), live YouTube Data API channel uploads.
- **Files modified by PR:** `src/data/agent-youtube-shorts.json`.
- **External side effects:**
  - Refreshes Google OAuth token (`oauth2.googleapis.com/token`).
  - Verifies authenticated channel matches `YOUTUBE_EXPECTED_CHANNEL_ID`.
  - Scans recent live YouTube uploads to prevent duplicates and sync `privacyStatus`.
  - Renders MP4 locally via Chromium + `ffmpeg` and **uploads a live YouTube Short** (`googleapis.com/upload/youtube/v3/videos`).
  - Opens/updates PR on `agent/youtube-shorts-latest` and attempts auto-merge.
- **Code-level safety gates & privacy-status mismatch:**
  - Refuses to upload if `GH_AGENT_PAT` is missing (hard exit `1`).
  - Channel-ID verification fails closed before upload.
  - Live duplicate scan fails closed before upload (`process.exit(1)` on scan error).
  - **IMPORTANT DEFAULT FINDING:** In code (`src/platform/agents/youtube-shorts.mjs:20`), `resolveYouTubePrivacyStatus()` safely defaults to `'private'` when `STACKPILOT_YOUTUBE_PRIVACY_STATUS` is `undefined`. **However**, `.github/workflows/agent-youtube-shorts.yml` explicitly sets `STACKPILOT_YOUTUBE_PRIVACY_STATUS: ${{ inputs.privacy_status || 'public' }}` and `workflow_dispatch` default `public` — so every scheduled daily run **uploads directly as `public`** without prior owner review.
  - **No change made in Phase 0.** Flagged as **Owner Decision #1** (`public` vs. `unlisted` vs. `private` default).
- **Unverified account-level state:** `GH_AGENT_PAT`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`, `YOUTUBE_EXPECTED_CHANNEL_ID`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, repo auto-merge setting — `unverified (account-level)`.

### 5. Agent 4 — `agent-vendor-outreach.yml`
- **Schedule:** `30 4 * * 2` (Tue 04:30 UTC) + `workflow_dispatch` (`vendor`).
- **Entrypoint:** `node scripts/agent-vendor-outreach.mjs --live --write --send-live --report-out /tmp/vendor-outreach-report.md`.
- **Permissions:** `contents: write`, `pull-requests: write`.
- **Inputs read:** `src/data/products.json`, `src/data/affiliate-programs.json`, `src/data/agent-vendor-outreach-drafts.json` (`6` drafts, all `pending_owner_review`), `src/data/agent-vendor-outreach-state.json` (`ahrefs: portal_only`, remaining 5 core vendors: `not_contacted`).
- **Files modified by PR:** `src/data/agent-vendor-outreach-drafts.json`, `src/data/agent-vendor-outreach-state.json`.
- **External side effects:** Optional Gemini/OpenAI API calls, **conditional Resend email send** (only if all gates pass), PR create/update on `agent/vendor-outreach-latest`, attempts auto-merge.
- **Code-level safety gates:**
  - `STACKPILOT_ALLOW_LIVE_OUTREACH_SEND: ${{ vars.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND || 'false' }}` — defaults to `'false'` when variable is unset.
  - Even if `'true'`, `scripts/agent-vendor-outreach.mjs` additionally requires: `--send-live`, `--write`, non-empty `RESEND_API_KEY`, valid cadence record (`MAX_OUTREACH_TOUCHES = 3`, `MIN_OUTREACH_COOLDOWN_DAYS = 7`, stop statuses respected), `vendor.contactEmailVerified === true`, email domain matching official vendor domain, and HTTPS `contactEmailSourceUrl` in official allowlist.
  - Every generated draft enforces `status === 'pending_owner_review'` and `ownerApprovalRequired === true`.
  - Runs `node --test tests/*.test.mjs`, `npm run build`, `node scripts/check-build.mjs`, `node scripts/release-preflight.mjs --json`.
- **Unverified account-level state:** Live GitHub repository variable `vars.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND` and secret `RESEND_API_KEY` are **`unverified (account-level)`** (also `GH_AGENT_PAT`, `GEMINI_API_KEY`, `OPENAI_API_KEY`).

### 6. Agent 5 — `agent-ceo-briefing.yml`
- **Schedule:** `30 3 * * 0` (Sun 03:30 UTC) + `workflow_dispatch`.
- **Entrypoint:** `node scripts/agent-ceo-briefing.mjs --live --write --report-out /tmp/ceo-briefing-report.md`.
- **Permissions:** `contents: write`, `pull-requests: write`.
- **Inputs read:** Internal repo JSON files (guides, drafts, outreach, shorts, vendor facts, operating policy).
- **Files modified by PR:** `src/data/agent-ceo-briefings.json` (`4` briefings recorded).
- **External side effects:** Optional Gemini/OpenAI API calls, PR create/update on `agent/ceo-briefing-latest`, attempts auto-merge. **Zero** external email/social/deploy side effects.
- **Code-level safety gates:** Duplicate briefing ID check, full `node --test tests/*.test.mjs`, `npm run build`, `node scripts/check-build.mjs`, `node scripts/release-preflight.mjs --json`.
- **Unverified account-level state:** `GH_AGENT_PAT`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, repo auto-merge setting — `unverified (account-level)`.

### 7. Supporting CI / Operations Workflows
- **`ci.yml`:** Runs on push to `main` and PR to `main`. Read-only (`contents: read`). Executes `npm ci`, `npm test`, and `npm audit --omit=dev --audit-level=high`.
- **`browser-qa.yml`:** Runs on PR to `main` and `workflow_dispatch`. Read-only (`contents: read`). Installs pinned `playwright@1.64.1` and `@axe-core/playwright@4.14.0`, runs `scripts/browser-acceptance.mjs` (desktop & mobile + axe across all built routes), uploads 7-day `stackpilot-browser-qa` artifact.
- **`agent-ops.yml`:** Runs on PR to `main` and `workflow_dispatch`. Read-only (`contents: read`). Verifies fail-closed `ops:report` (`canPublish`, `canMonetize`, `canSpend` all false) and `operating-backlog` (`execution === 'advisory-only'`), runs legacy `anonymous-preview-probe.mjs` (probing 2 routes on the historical Netlify preview host — flagged as follow-up to retire or re-scope), and uploads 3-day/7-day artifacts.
- **`ai-router-smoke.yml`:** Manual `workflow_dispatch` only. Read-only (`contents: read`). Calls `scripts/ai-router-smoke.mjs --live` with Gemini/OpenAI secrets to verify free-tier routing.

---

## Key findings & owner decisions required before Phase 1

1. **Agent 3B default visibility (`public` vs. `unlisted` vs. `private`):** Code defaults to `private`, but `.github/workflows/agent-youtube-shorts.yml` overrides scheduled uploads to `public`. Decide whether to keep `public` or move to `unlisted`/`private` pending owner review.
2. **Confirm `vars.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND`:** Verify in GitHub Settings → Secrets and variables → Actions that it is unset or `'false'` (`unverified (account-level)`).
3. **Confirm repo auto-merge & `main` branch protection:** All 6 scheduled workflows run `gh pr merge --auto --squash --delete-branch`. Confirm which workflows should auto-merge (e.g., Agent 1 fingerprint updates) vs. wait for owner review (e.g., Agent 2 buyer guides, Agent 4 outreach drafts).
4. **Legacy `anonymous-preview-probe.mjs` in `agent-ops.yml`:** Still probes the legacy Netlify preview host while production runs on Cloudflare Workers. Decide whether to update or retire in a later phase.
5. **Cloudflare Git integration & edge cache purge:** Confirm account-level Workers deployment branch/auto-deploy settings (`unverified (account-level)`).
