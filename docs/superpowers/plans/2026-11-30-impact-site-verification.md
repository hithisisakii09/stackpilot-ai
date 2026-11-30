# Impact.com Site Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Add the supplied impact.com verification meta tag to the homepage head.

**Architecture:** Keep the change static and local to the homepage head beside the existing Google verification tag. No runtime, dependency, header, or governance changes.

**Tech Stack:** Astro, Node.js 26.13.1, npm.cmd.

**Spec:** User task dated 2026-11-30.

## Global Constraints

- Preserve the exact requested tag: `<meta name="impact-site-verification" value="df3b5ddb-5a8a-4739-a5e4-d52d12674074" />`.
- Modify no other pages, scripts, CSS, CSP headers, or governance configuration.
- Add no npm dependencies and do not alter migrations 0001 through 0011.
- Keep the work on `chore/impact-site-verification` based on current `origin/main`.

## Review Focus

- The verification tag appears exactly once in source and in generated homepage HTML.
- Its placement remains inside `<head>` adjacent to the Google verification tag.
- Build normalization may remove the source self-closing slash; verify emitted HTML semantically.
- Migrations remain LF-only and checksums unchanged.
- No dependency manifest changes or extra application files enter the diff.

---

## Task Structure

### Task 1: Add homepage verification metadata

**Files:**

- Modify: `src/pages/index.astro` only for product behavior.
- Verify: built `dist/index.html`; run requested repository checks.

**Interfaces:**

- Consumes: supplied verification identifier from the user request.
- Produces: one static meta element in the homepage `<head>`.

- [x] Write and run a focused assertion before implementation; confirm it fails without the meta tag.
- [x] Add the exact tag beside Google verification metadata.
- [x] Confirm the focused assertion passes.
- [x] Run `npm.cmd test`, build checks, migration integrity check, and `node scripts/create-private-preview-package.mjs`; Node tests passed 1,033/1,033 with 4 skipped, while the npm command stopped at persistence because reviewed PostgreSQL 16/18 initdb binaries were unavailable.
- [x] Commit, push, and open draft PR #74 to `main`.
