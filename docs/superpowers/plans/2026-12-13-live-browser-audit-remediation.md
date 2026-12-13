# Live browser audit remediation

## Goal

Resolve the reported privacy/trust copy, interaction, data presentation, and visual bugs while preserving the existing CSP, static architecture, zero-dependency policy, and owner-only release gates.

## Scope and files

- Privacy and public copy: `src/pages/privacy/index.astro`, `src/pages/disclosure/index.astro`, guide pages, `src/pages/about.astro`, `src/pages/contact.astro`, and affected tool pages.
- Interactive behavior: `public/scripts/luminous-bento.js`, `src/pages/tools/software-cost-calculator/index.astro`, `public/scripts/compare-picker.js`.
- Content mapping: `src/pages/software/[id].astro` and verified vendor documentation data.
- Styling and controls: `public/styles/executive-theme.css`, homepage and software directory Astro pages, plus affected tool page markup.
- Regression coverage: focused page/script contract tests and `scripts/browser-acceptance.mjs`.

## Risks and constraints

- Do not claim hosting analytics, privacy, or security settings beyond evidence in the repository; use narrowly accurate copy.
- Preserve all commercial/affiliate approval values, strict CSP, no inline script expansion, and no `innerHTML`.
- Do not modify package manifests, lockfiles, or migrations; add no dependencies.
- Git metadata and GitHub authentication are unavailable in this checkout; PR creation cannot be completed here.

## Test-first plan

1. Add regression tests for removed draft/contact wording, modal interaction contracts, selected calculator horizon and copy feedback, live compare re-render, non-duplicate vendor snapshots, dynamic homepage comparison counts, and tool copy-button behavior.
2. Run focused tests and confirm the new expectations fail before implementation.
3. Implement changes in small groups, rerunning each focused test after its group.
4. Review all changed copy/data for unsupported assurances, CSP for inline scripts, affiliate values, and accidental release-setting changes.
5. Run `npm.cmd run build`, `npm.cmd run check:build`, `npm.cmd run release:preflight`, full Node tests, and `node --check scripts/browser-acceptance.mjs`; run browser acceptance if its existing Playwright/Chromium dependencies are present.

## Release gate

Prepare a development-branch PR only after verification. Do not modify `main`, merge, promote hosting, enable indexing, activate affiliates, or spend.
