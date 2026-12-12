# UX audit: trust and interaction fixes

## Scope
- Remove prototype copy and internal/UAT links from public entry points; keep honest affiliate and evidence disclosures.
- Normalize evidence labels using only dated, source-backed snapshots.
- Repair Compare Tray URL handoff and comparison hydration, use existing documentation records in comparison output, and keep cost modeling clearly estimated.
- Simplify recommendation UX where team/budget evidence does not support deterministic fit claims.
- Improve directory active/selected contrast, homepage marquee spacing, and calculator output structure.

## Files/interfaces
- Public editorial copy: homepage, about, methodology, disclosure, guides, footer and related tests.
- Comparison: `public/scripts/luminous-bento.js`, `public/scripts/compare-picker.js`, `/compare/` catalog payload and tests.
- Vendor snapshot source: `verified-vendor-facts.json`, validated extended catalog and display helpers; no unverified price values will be promoted to verified facts.
- Software profile snapshot card: dynamic legacy and extended profile route.
- Cost calculator: existing local calculator script plus semantic output card.
- Styles and browser/regression tests for contrast, marquee clipping, CSV, CSP, and leaked phrases.

## Trust and safety constraints
- No fabricated pricing, caps, or suitability; missing values remain explicitly unavailable.
- Do not change affiliate approval or URL data, package manifests, SQL migrations, release gates, production settings or branch main.
- Preserve strict CSP, external scripts only, zero `innerHTML`, local-only cost estimates.
- Keep private preview identity/UAT tools unlinked publicly; their route and release controls remain intact.

## Test plan
1. Add regression assertions for public copy/link leaks, selected-tool URL payloads and immediate comparison render, evidence snapshots, calculator DOM safety, and filter/button states.
2. Run focused tests to record RED; implement the smallest cohesive changes.
3. Run full Node tests, data validation, build, check:build, release preflight, Chromium acceptance and axe if local tooling allows.
4. Review generated HTML for forbidden phrases, CSP, external embeds, affiliate invariants and canonical route metadata.

## Release gates
- Local changes only; Git metadata/CLI availability must be rechecked before attempting a branch or PR.
- No merge or production promotion; protected preview evidence is reported only if available.
