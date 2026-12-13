# Buyer Tool and Editorial Visual Polish

## Goal

Add structured, accessible result summaries to seven local-only tools and finish focused consistency fixes across the homepage, software directory, software profiles, comparison page, and migration guides. Preserve exports, strict CSP, zero inline event handlers, zero `innerHTML`, no dependencies, and the existing private-preview release gates.

## Implementation sequence (test first)

1. Extend route/source regression tests for summary cards and feedback across the seven tools, synchronized briefing dots, rendered-card counts, focus-visible states, evidence-backed profile limits, print controls, and migration-guide contents. Run the focused tests and record RED.
2. Add one small safe DOM renderer for status, explicit KPI metrics, findings, and an accessible plain-text `<details>` report. Integrate it with existing calculations without changing CSV/text export data or sending input anywhere.
3. Fix homepage briefing/count/ring layout, directory focus states, profile snapshot selection/fallback copy, compare print/PDF and confirmation text, and guide table-of-contents/evidence/Shorts preview content.
4. Update Chromium browser assertions to exercise the changed interactive states without adding packages.
5. Review CSP/no-inline/no-`innerHTML`, source claim boundaries, localization, and generated HTML. Run the requested build, static checks, preflight, test suite, and browser acceptance where installed.

## Interfaces and files

- New browser utility: `src/lib/tool-summary.mjs`, called with a target element and explicit `{status, tone, metrics, findings, report}` values.
- Seven tool pages retain their existing report textareas as export sources and add semantic result containers.
- `public/styles/executive-theme.css` provides shared summary, focus, radial-summary, and print styling.
- Browser behavior remains in existing external Astro-bundled scripts; no inline handlers, remote embeds, network calls, or new packages.
- Tests use Node's existing test runner and built `dist` only where a build is already required by the suite.

## Risks and constraints

- Never imply user-entered numbers or self-attested gates are vendor-verified, independently tested, or operational authorization.
- Render every user-derived string through `textContent`; keep CSV generation and formula defenses unchanged.
- Profile excerpts must come from documented snapshot rows; use a direct buyer verification prompt when evidence is absent.
- Print CSS must preserve comparison evidence and cost estimates while hiding interactive and site chrome.
- No package manifests, SQL migrations, affiliates, spending, merge, public launch, or production settings may change.

## Release gates

Run `npm.cmd run build`, `npm.cmd run check:build`, `npm.cmd run release:preflight`, `node --test tests/*.test.mjs`, `node --check scripts/browser-acceptance.mjs`, and `node scripts/browser-acceptance.mjs`. Report any environmental limitations and exact test counts. Git/PR operations require usable repository metadata and authentication; merge and production promotion remain owner-only.

## Follow-up: software directory filter chip background

The category switch exposed the inherited global `button` 200 ms background transition: Chromium sampled an intermediate dark gray while the inactive `All` chip moved to white. The fix uses a zero-duration background transition on `.filter-pill`, sets the base/inactive background to pearl white, and explicitly preserves white on inactive hover/focus. The `+ Compare` / `✓ Selected` control likewise now snaps its background state while retaining border and text-color transitions, avoiding a follow-on race in the same browser flow. Browser acceptance waits up to one second for the settled computed value. Regression tests were run first and failed because the controls had no state-specific transition overrides; they pass after the CSS fix.

The next browser failure sampled the selected toggle during its existing 180 ms text-color transition. The pressed-state background was already correct; browser acceptance now waits (bounded to one second) for the selected text color to settle to white before asserting it. The CSS transition is preserved.

## Follow-up: long vendor names on mobile comparison routes

The all-route mobile sweep found horizontal overflow on `/compare/semrush-vs-screaming-frog/`. The cost-share readout forced the entire vendor label to remain on one line. At mobile widths, allow the label to wrap (`overflow-wrap: anywhere`) while keeping the numeric value itself unbroken. The regression checks that the mobile label can wrap and the amount stays `nowrap`; run the browser sweep when Chromium tooling is available.

Verification: build, static route smoke, and release preflight pass. The full Node suite has one environment-only Git inventory failure because this workspace has no `.git` directory. Chromium acceptance is not runnable here because `playwright` is not installed.
