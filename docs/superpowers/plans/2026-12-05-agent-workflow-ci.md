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

## Session verification record

- RED: the new six-workflow `GH_AGENT_PAT` contract failed first on `agent-research-monitor.yml`, which still used `secrets.GITHUB_TOKEN`.
- GREEN: focused regression set passed 59/59 after the token and sitemap changes, both before and after a fresh 63-page Astro build.
- Cold `npm.cmd test`: 945/967 passed, 18 failed, 4 skipped in this workspace. Failures include the Git inventory guard (no usable repository metadata here), platform integration suites, one Astro security assertion, and one local-control-plane CLI assertion. This does not establish a clean full-suite result.
- `npm run build`: passed; 63 pages generated.
- `node scripts/create-private-preview-package.mjs`: cannot produce a valid package because `PREVIEW_SOURCE_COMMIT` requires the exact 40-character source SHA and the workspace has no Git metadata.
- Migrations: all 11 SQL migrations `0001`–`0011` were left untouched; scanned CRLF count is 0. No dependency files were edited.
- Live GitHub runs, exact failure logs, branch/commit/push, and exact-SHA CI remain unverified because `gh` is unavailable and `git rev-parse` reports this workspace is not a repository.
