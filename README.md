# StackPilot AI

**Independent B2B SaaS research, dated vendor-documentation comparisons, and interactive cost tools for small service and marketing agencies.**

Live production site: [https://stackpilotai.app/](https://stackpilotai.app/) (Astro static site deployed on **Cloudflare Workers** via `wrangler.jsonc` with `ASSETS` binding serving `./dist` and `worker/index.mjs` handling API routes and `/go/` redirects).

## Catalog & site scope

Current counts verified against `src/data/*.json` and `public/sitemap.xml`:

- **20 software profiles** across CRM, SEO, and Hosting (`6` core in `src/data/products.json` + `14` extended in `src/data/extended-catalog.json`)
- **16 side-by-side comparisons** (`3` core pairs in `src/lib/public-comparison-routes.mjs` + `13` extended comparisons in `src/data/extended-catalog.json`)
- **18 buyer guides** (`3` static guides + `15` grounded agent-generated guides in `src/data/agent-buyer-guides.json`)
- **9 public interactive tools**, including `/tools/ai-stack-advisor/` (**Stack Shortlist Finder**), cost calculators, checklists, and audit scopes
- **75 indexed public URLs** in `public/sitemap.xml` (including `/partners/` and `/terms/`; `public/robots.txt` disallows `/tools/private-uat-worksheet/`, `/preview-build/`, and `/research/`, which also carry `noindex, nofollow, noarchive`)

## Dynamic affiliate disclosures & outbound links

Affiliate disclosure copy on `/`, `/methodology/`, `/disclosure/`, and `/compare/[slug]/` is generated dynamically from `src/lib/outbound-links.mjs` (`hasActiveAffiliates()` and `getActiveAffiliateSlugs()`), backed by `src/data/affiliate-programs.json`:

- A vendor link becomes an affiliate redirect **only** when `acceptedByProgram === true`, `acceptedTerms === true`, and `trackingUrl` is a valid `https://` URL.
- **Currently active affiliate partner slug:** `cloudways`, served via `/go/cloudways` (`HTTP 302`, `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`, `rel="sponsored noopener noreferrer"`).
- All other catalog vendors redirect via `/go/<slug>` to their canonical official `https://` website with `rel="noopener noreferrer"`.
- Affiliate status never affects recommendation ordering or scoring.
- **Source of truth note:** `src/data/affiliate-programs.json` (read through `src/lib/outbound-links.mjs`) is the sole source of truth for active affiliate redirects. `src/data/products.json` intentionally retains legacy `affiliateUrl: null` and `verified: false` fields until separate human editorial approval.

## AI Stack Advisor Worker & rate limiting

`worker/index.mjs` handles:

- `POST /api/stack-advisor` — uses Gemini free-tier models (`gemini-3.5-flash-lite` with fallback to `gemini-3.8-flash`) when `GEMINI_API_KEY` is configured, strictly grounded to catalog IDs, and falls back to the deterministic catalog scorer (`scoreCatalogDeterministically`) if the API key is missing, rate-limited, or errors. Missing/non-numeric prices remain `null` (`withinBudget: null`) and are never defaulted to `$20`; a `$0` budget strictly marks paid products (`estimatedMonthlyUsd > 0`) as `withinBudget: false`.
- `POST /api/pricing-alert` — validates alert subscriptions and sends via Resend when `RESEND_API_KEY` is configured (returns `unconfigured-fallback` otherwise).
- `GET|HEAD /go/<slug>` — allowlisted `302` outbound redirect handler with open-redirect protection.

**Rate-limit policy:** `10 requests/minute/IP` enforced via `checkIpRateLimit()` (**fail-closed**):

- Returns `HTTP 429` (`Retry-After: 60`) when the per-IP limit is exceeded.
- Returns `HTTP 503` (`Retry-After: 60`) when `caches.default` is unavailable or throws, preventing silent bypasses to unlimited AI requests.
- Trade-off: Cloudflare's Cache API (`caches.default`) is scoped per PoP and eventually consistent. SQLite-backed Durable Objects (`new_sqlite_classes`) are supported on the Workers Free plan (100k rows written/day, 5M rows read/day, 5 GB total) as a future upgrade path once validated via a Wrangler dry-run.

## Scheduled GitHub Actions workflows (₹0 free tier)

Six scheduled workflows run on GitHub Actions (all attempting `gh pr merge --auto --squash --delete-branch` when repo auto-merge is enabled):

| Workflow | Schedule (UTC) | Purpose | Publishes vs. Drafts/Monitors |
| --- | --- | --- | --- |
| `agent-research-monitor.yml` (Agent 1) | Daily `02:30` (`30 2 * * *`) | Checks official vendor doc fingerprints and refreshes `checkedAt` + `sitemap.xml` | Monitors & updates snapshots via PR |
| `agent-seo-builder.yml` (Agent 2) | Mon/Wed/Fri `03:30` (`30 3 * * 1,3,5`) | Generates one grounded buyer guide in `src/data/agent-buyer-guides.json` and syncs `public/sitemap.xml` | Publishes buyer guides via PR |
| `agent-traffic-distribution.yml` (Agent 3) | Mon/Thu `05:00` (`0 5 * * 1,4`) | Generates distribution packs in `src/data/agent-distribution-drafts.json` (`pending_owner_review`) | Drafts only (requires owner approval) |
| `agent-youtube-shorts.yml` (Agent 3B) | Daily `06:00` (`0 6 * * *`) | Uploads a YouTube Short and logs it via PR | **Publishes directly to YouTube** (workflow defaults to `public`; code helper defaults to `private`) |
| `agent-vendor-outreach.yml` (Agent 4) | Tue `04:30` (`30 4 * * 2`) | Generates partnership outreach drafts; live email send gated off by `vars.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND` (code default `'false'`; live value `unverified (account-level)`) | Drafts only by default |
| `agent-ceo-briefing.yml` (Agent 5) | Sun `03:30` (`30 3 * * 0`) | Compiles weekly operational briefing via PR | Monitors & reports only |

Supporting non-scheduled workflows: `ci.yml`, `browser-qa.yml`, `agent-ops.yml`, and `ai-router-smoke.yml`.

See the Phase 0 audit docs for full side effects, the **41 disabled logical roles** (`src/platform/agents/roles.mjs`), and Phase 1 central workflow contracts:
- [docs/phase-0-audit/workflow-side-effect-matrix.md](docs/phase-0-audit/workflow-side-effect-matrix.md)
- [docs/phase-0-audit/platform-inventory.md](docs/phase-0-audit/platform-inventory.md)
- [docs/phase-0-audit/workflow-contracts.md](docs/phase-0-audit/workflow-contracts.md)

## Local development & commands

Requires Node.js `>=22.23.4`.

```powershell
npm ci
npm test
npm run dev
```

Common checks (use `npx.cmd` instead of `npx` on Windows PowerShell if execution policy blocks `.ps1` shims):

```powershell
npm run check:data
npm run build
npm run check:build
npm run release:preflight
npm run ops:report
npm run partners:queue
```

`npm test` runs `tests/*.test.mjs`, persistence tests, catalog validation, Astro production build, build smoke checks, and release preflight checks.

## Budget & governance

- Operating budget: **₹0/month**, delegated spend: **₹0** (`config/operating-policy.json`).
- No paid Cloudflare plans, paid APIs, or unapproved vendor spending.
- Development guidelines and safety boundaries: [AGENTS.md](AGENTS.md).
