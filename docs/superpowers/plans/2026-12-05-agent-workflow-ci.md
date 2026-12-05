# Agent CI and dynamic route growth

## Goal

Allow bot-created pull requests from the six autonomous agent workflows to trigger repository CI, and keep route/sitemap tests valid as reviewed guides and Shorts increase generated content. Do not change migration files, dependencies, publication settings, or workflows outside the six named agents and CI.

## Files and interfaces

- `tests/phase-20-polish.test.mjs` and `tests/phase-22-qa-hardening.test.mjs`: sitemap assertions must require at least the current 59 public URLs, required baseline routes, no private routes, and no `workers.dev` origins.
- `tests/seo-polish.test.mjs`: maintain data-derived route coverage and reject private or `workers.dev` sitemap entries.
- `tests/phase-24-safe-autonomy.test.mjs`: assert that each of the six agent workflows supplies `GH_TOKEN` with the `GH_AGENT_PAT` then `github.token` fallback for the `gh` operations.
- `.github/workflows/agent-{research-monitor,seo-builder,traffic-distribution,youtube-shorts,vendor-outreach,ceo-briefing}.yml`: use the same token fallback for PR creation/edit/view and auto-merge; keep Git pushes on the existing checkout token unless a workflow requires otherwise.
- `.github/workflows/ci.yml` and `.github/workflows/browser-qa.yml`: retain pull-request triggers and read-only validation permissions.

## Plan and verification

1. Add focused regression assertions first and observe them fail against the current exact-count/token setup.
2. Make the minimal assertion and workflow changes, with no new dependencies.
3. Review token scope assumptions, branch targets, external effects, private route leakage, and generated-route behavior.
4. Run focused Node tests, then the requested cold `npm.cmd test` and private-preview package generation; verify migration line endings and dependency changes.
5. Report unavailable live GitHub run, CI, preview, commit, and PR evidence separately. Do not treat CI or `--auto` as owner UAT or public-release approval.

## Risks and release gates

- `GH_AGENT_PAT` must be a narrowly scoped repository token with contents and pull-request write permissions. If absent, `github.token` remains the fallback, but GitHub may not schedule CI for bot-created PRs.
- Auto-merge remains conditional on repository policy and successful required checks. No public deployment, indexing, affiliate activation, or paid action is in scope.
- This workspace currently does not expose a usable `.git` repository or `gh` executable; live PR/run inspection, branch creation, commit, and push require a Git-enabled environment.

## Method references

- gstack `plan-eng-review`: https://github.com/garrytan/gstack/tree/main/plan-eng-review
- Superpowers `writing-plans`: https://github.com/obra/superpowers/blob/main/skills/writing-plans/SKILL.md
- Superpowers `test-driven-development`: https://github.com/obra/superpowers/blob/main/skills/test-driven-development/SKILL.md
- Superpowers `verification-before-completion`: https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md

## Initial workspace verification record (superseded)

- RED: the new six-workflow `GH_AGENT_PAT` contract failed first on `agent-research-monitor.yml`, which still used `secrets.GITHUB_TOKEN`.
- GREEN: focused regression set passed 59/59 after the token and sitemap changes, both before and after a fresh 63-page Astro build.
- Cold `npm.cmd test`: 945/967 passed, 18 failed, 4 skipped in this workspace. Failures include the Git inventory guard (no usable repository metadata here), platform integration suites, one Astro security assertion, and one local-control-plane CLI assertion. This does not establish a clean full-suite result.
- `npm run build`: passed; 63 pages generated.
- `node scripts/create-private-preview-package.mjs`: cannot produce a valid package because `PREVIEW_SOURCE_COMMIT` requires the exact 40-character source SHA and the workspace has no Git metadata.
- Migrations: all 11 SQL migrations `0001`–`0011` were left untouched; scanned CRLF count is 0. No dependency files were edited.
- Live GitHub runs, exact failure logs, branch/commit/push, and exact-SHA CI remain unverified because `gh` is unavailable and `git rev-parse` reports this workspace is not a repository.

## Agent 3B canonical URL normalization

### Goal and interfaces

- In `src/platform/agents/youtube-shorts.mjs`, normalize only parsed AI storyboard descriptions before strict validation: when the string omits the selected target URL, append a bounded `Read the full breakdown: <canonical URL>` suffix. Leave raw-HTML, URL, length, tracking, and claim checks in `validateShortsStoryboard` unchanged.
- In `tests/platform-agent-youtube-shorts.test.mjs`, cover both strict validator rejection without a canonical URL and `runYouTubeShortsAgent` normalization followed by successful validation.
- The Agent 2 dynamic sitemap assertions and six GH_TOKEN PR API settings are already present in current main from PR #83. Add the GH_AGENT_PAT checkout input in all six workflows as explicitly requested.

### TDD and verification

1. Add the URL-omission regression test first; run it and record RED.
2. Add the minimal description normalizer immediately before `validateShortsStoryboard`; run the focused test and record GREEN, including overlength truncation and HTML rejection.
3. Run focused SEO/Shorts tests and full `npm.cmd test` from a cold `dist` state; generate the private preview package only with the exact commit SHA.
4. Verify 11 migrations unchanged with zero CRLF pairs, no dependency changes, and clean diff; inspect the exact SHA checks before push.

### Risks and release gates

- Keep `validateShortsStoryboard` strict. Only strings returned by `JSON.parse` are eligible for description normalization; malformed structures continue through existing fail-closed validation.
- The canonical URL must survive any description truncation; the combined string must remain within the existing 2,500-character YouTube bound. Do not strip or accept HTML; existing checks reject it.
- No publish, spend, production unlock, or affiliate changes are in scope.
- The old `fix/agent-ci-and-automerge` commit was already merged in PR #83. Its branch was reset to current `origin/main` in this new LF worktree; latest changes will be pushed as a new commit on that branch.

## Verification in the real Git worktree

- Current main base after fetch: `07a0d1d978f235fb725ce20da3838b5ab4c7bb83`. Prior CI/sitemap commit `5064ee9` is already in main via merged PR #83. Agent 2 run `47522629752` succeeded on `c26a390`; prior failing run `47347418864` reached repository validation and failed on Dec 4. Latest Agent 3B run `47533784817` failed at the Shorts publisher step on `07a0d1d`. GitHub returned HTTP 403 for archived job-log requests; the user supplied the observed canonical-URL rejection and the new local regression reproduces it.
- TDD RED: parser test returned `invalid_ai_response` when the generated description omitted the target URL. Checkout-token assertion failed on Agent 1 while checkout still used the default token. GREEN: focused Shorts/autonomy suite passed 29/29 after fixes.
- Cold `npm.cmd test`: 1,039 Node tests, 1,035 passed, 0 failed, 4 skipped. The overall command stopped at `test:persistence` because approved PostgreSQL 16/18 binaries are not installed on this Windows host (`Approved PostgreSQL binaries unavailable`).
- `npm.cmd run build`: PASS, 64 pages. `node scripts/check-build.mjs`: PASS, 36-page smoke. `node scripts/release-preflight.mjs --json`: PASS, 64 routes, 1,811 links, 159 assets, zero violations; remote access and release gates remain unverified/closed.
- `npm ci` installed only the locked dependencies; package manifests were unchanged. All 11 migrations remain untouched; `migration-crlf=0`. Changed text files are LF and `git diff --check` is clean.
- The private preview package and push/PR remain pending until a commit supplies the exact source SHA and the final package check completes.