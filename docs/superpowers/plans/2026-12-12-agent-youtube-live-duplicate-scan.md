# Agent 3B Live YouTube Duplicate Scan

## Scope

Prevent Agent 3B from repeating topics using the channel's uploads playlist as an additional source of truth, publish on a daily cadence, and ensure an uploaded Short is recorded to a branch/PR before relying on merge-gated checks. Preserve zero-new-dependency and zero-cost AI constraints. No live upload or fabricated history entry.

## Plan

1. Test the YouTube uploads playlist scanner with mocked OAuth-protected API responses and test URL/title matching against guide/comparison target inventory.
2. Scan live uploads before AI generation, skip matching canonical URLs/slugs/titles, and fail closed when the authorized channel scan cannot complete.
3. Set Agent 3B workflow cadence to daily and assert guide and comparison targets stay in its candidate pool.
4. Reorder workflow persistence so a successful upload is committed and a PR opened before CI checks; require the PAT needed to trigger PR checks and preserve CI-gated auto-merge.
5. Inspect persisted history for unique verified upload records; do not add any unverified item.
6. Run the requested build and complete test suite, review changes, and push a development branch for PR checks.

## Interfaces and risks

- `fetchRecentYouTubeUploads({accessToken, fetchImpl, maxPages})` uses fixed HTTPS YouTube Data API v3 endpoints, bounded pagination, and sanitized failures.
- `findLiveUploadedTargets(...)` maps channel video titles/descriptions back to known canonical StackPilot guide/comparison pages.
- The live scan runs before AI generation. Failure to enumerate the channel aborts before AI, rendering, or upload.
- Workflow PR checks rely on `GH_AGENT_PAT`; a missing token fails before any upload so the run cannot orphan an unrecorded upload. Upload history PR is opened before asynchronous checks and auto-merge remains check-gated.
- Real channel data is read-only. No upload records are synthesized or edited without verified API evidence.

## Release gates

- All relevant tests pass; requested full build/test commands are reported accurately.
- No package manifests, lockfiles, or SQL migrations change.
- Do not merge or push to `main`; create only a development branch/PR.

## GSTACK REVIEW REPORT

- Only fixed Google API hosts and read-only endpoints are added; access token remains in the Authorization header and never enters report output.
- Pagination and timeouts are bounded. Video content is treated as untrusted text and only parsed for known StackPilot URLs/slugs/title identity.
- Live duplicate scan occurs before AI calls; any authentication/API failure stops publication.
- Successful upload metadata is persisted on an agent branch before CI; CI is the gate to auto-merge.

## Verification record

- RED observed: new live-scan test first failed because the scanner export did not exist; initial schedule and workflow-contract checks also failed.
- Focused GREEN: AI, Shorts, and autonomy workflow tests pass **48/48**.
- Requested build: `npm.cmd run build` passed; Astro built 67 pages.
- Requested full test command: **1,048 passed, 1 failed**. The remaining failure is `private-research-material-git-guard.test.mjs`; it cannot run Git inventory checks because this shell does not see the repository metadata.
- Live OAuth check: skipped because `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and `YOUTUBE_REFRESH_TOKEN` are absent from this process environment. No channel data was changed or fabricated.
- Shipping: Git status/diff/branch and push are blocked because Git reports this workspace is not a repository in the standard shell. An earlier elevated review was rejected by the automatic approval system usage limit; it must not be bypassed.
- Source-level root cause: the previous workflow ran full tests/build/preflight after upload but before creating the history PR, so a check failure prevented persistence. Its optional `GITHUB_TOKEN` fallback can leave PR workflows approval-required, so auto-merge checks remain expected until a maintainer approves those runs. The new flow persists to a branch/PR before CI and requires `GH_AGENT_PAT` before publishing.
