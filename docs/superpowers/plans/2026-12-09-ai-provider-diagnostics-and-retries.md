# AI Provider Diagnostics and Bounded Retries

## Scope

Improve failure visibility and transient recovery in the existing live AI runner used by `scripts/agent-youtube-shorts.mjs`. Preserve the current free tier model registry and its zero minor unit cost guard. No dependency, package, lockfile, or migration changes.

## Plan

1. Add tests for sanitized per-attempt diagnostics in final failures and the Shorts report, including API key redaction.
2. Add bounded two-retry exponential backoff for HTTP 429/503, then continue the existing model fallback chain.
3. Expose a sanitized `errorMessage` from the live runner and include it in the Shorts error report.
4. Run `npm.cmd run build` and `node --test tests/*.test.mjs`; review changed files and release gates.

## Interfaces and risks

- `executeLiveRoutedPrompt()` keeps the stable `reason` code and adds a sanitized `errorMessage` on total provider failure.
- Attempt records retain provider/model, HTTP status, and short failure details. Tokens are redacted before serialization.
- Backoff is limited to HTTP 429 and 503; two retries use 100ms and 200ms delays. The model registry still rejects non-free tiers or any non-zero estimated cost.
- Live Shorts publication remains behind its existing explicit environment gates; no live calls are used for tests.

## Release gates

- Requested local build and complete Node test suite pass.
- Do not change `main`, merge, promote a preview, or publish. Use a development branch/PR only when Git metadata and GitHub access are available.

## GSTACK REVIEW REPORT

- Failure diagnostics are bounded and sanitized; raw API response bodies are not added to reports.
- Retry count and target HTTP statuses are bounded. Fallback model costs remain exactly zero by existing router validation.
- No package files, SQL migrations, publishing controls, or secrets are changed.

## Verification record

- RED: focused tests initially failed because final diagnostics were absent and 429/503 responses did not retry.
- GREEN: focused AI adapter and Shorts tests passed; the added Shorts report assertion passed separately.
- Full-suite check: 950 passed, 20 failed. Failures include unavailable `astro` and `drizzle-orm` packages and a Git inventory guard that cannot access repository metadata in this environment.
- Build check: `npm.cmd run build` stopped because the `astro` executable is unavailable. No dependency installation was attempted.
- Shipping check: Git metadata is inaccessible and GitHub CLI is unauthenticated, so no commit, push, or PR could be created.
