# Phase 24 YouTube privacy test isolation

## Goal

Make the default privacy assertion deterministic when `STACKPILOT_YOUTUBE_PRIVACY_STATUS=public` is inherited, and scope that variable to the Agent 3B publisher step only.

## Files and behavior

- `tests/phase-24-safe-autonomy.test.mjs`: temporarily clear and restore the environment variable around the unset-default assertion; assert workflow scope.
- `.github/workflows/agent-youtube-shorts.yml`: remove privacy status from job-level `env` and set it on `Run YouTube Shorts Publisher` only.

## TDD and verification

1. Strengthen the test first and run it with `STACKPILOT_YOUTUBE_PRIVACY_STATUS=public`; expect the workflow-scope assertion to fail.
2. Move the variable to the publisher step and rerun the env-set regression test.
3. Delete `dist/`, run `npm.cmd test`, then run the build and private preview packager bound to the exact commit SHA.
4. Check migrations 0001–0011, dependencies, diff, commit, push and create a draft PR.

## Safety and release gates

Only the live publisher step needs the selected upload visibility. Do not enable publishing outside existing live controls, change affiliate/production policy, or install PostgreSQL/system packages to bypass missing local prerequisites.
## Verification record

- RED with `STACKPILOT_YOUTUBE_PRIVACY_STATUS=public`: Phase 24 failed on the new job-scope assertion while the privacy value remained at job level.
- GREEN with the same environment set after moving the value: `node --test tests/phase-24-safe-autonomy.test.mjs` passed 12/12.
- Cold `npm.cmd test`: 1,039 tests, 1,035 passed, 0 failed, 4 skipped. The persistence stage could not start because approved PostgreSQL binaries are unavailable on this Windows host.
- Build: 64 pages. Build smoke passed for 36 pages; release preflight passed 64 routes, 1,811 links, 159 assets, zero violations.
- Package manifests unchanged; 11 SQL migrations untouched with CRLF count 0. Package generation will be bound to the exact commit SHA.