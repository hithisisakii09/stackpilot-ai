# Public YouTube Channel Links

## Goal
Add the official StackPilot AI YouTube channel to the shared public footer and About page, preserving the existing three-column footer and public-route safety.

## Files and interfaces
- Extend `tests/phase-20-polish.test.mjs` with assertions for the channel URL, link attributes, existing footer privacy/disclosure/email links, three columns, and absence of private route links.
- Add a brief channel-verification reference and safe external link to `src/pages/about.astro`.
- Add the safe external channel link to `src/components/PublicFooter.astro`.

## Risks and release gates
- External link opens a new tab; require `rel="noopener noreferrer"`.
- Keep zero inline scripts and no `innerHTML` use.
- Do not change package manifests or SQL migrations.
- Verify the focused regression test red/green, production build, and complete Node test suite; inspect final diff before pushing a draft PR.
