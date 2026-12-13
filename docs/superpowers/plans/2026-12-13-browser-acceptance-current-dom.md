# Browser acceptance current DOM alignment

## Goal

Repair browser acceptance after the homepage advisor and calculator textarea were replaced. Cover the public discovery flow, the software directory Compare Tray handoff, auto-rendered comparison state, and structured cost summary using the current DOM contracts.

## Scope and files

- `scripts/browser-acceptance.mjs`: replace removed homepage advisor steps, exercise `/software/` category filters and Compare Tray `a/b/c` URL handoff, validate `/compare/` query hydration and rendering, and assert the current calculator summary/copy interactions.
- `tests/browser-acceptance-current-dom.test.mjs`: guard the acceptance script against the removed selectors and require coverage of the current interactions, including three-tool versus two-tool table header counts.

## Risks and constraints

- Keep assertions tied to rendered user-visible outcomes and stable IDs; avoid implementation details that are not user contracts.
- Preserve the existing desktop/mobile route sweep, privacy checks, and accessibility checks.
- Do not change product pages, dependencies, package manifests, migrations, production settings, or affiliate controls.
- Local Chromium may be unavailable if Playwright is not installed; report that separately from Node tests and static build checks.

## Verification

1. Add the contract test and confirm it fails against the stale browser script.
2. Update the acceptance script and rerun the contract test.
3. Run `npm.cmd run build`, `npm.cmd run check:build`, `npm.cmd run release:preflight`, and `node --test tests/*.test.mjs`.
4. Run browser acceptance if its existing Playwright/Chromium dependencies are available; do not add dependencies.
