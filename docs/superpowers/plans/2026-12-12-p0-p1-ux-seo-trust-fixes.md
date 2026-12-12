# P0/P1 UX, SEO, and trust fixes

## Scope
- Normalize canonical URLs centrally and preserve one canonical per public page; review robots and sitemap coverage.
- Make `/compare/` state shareable, validated, accessible, and update the pricing-notification mailto.
- Add compact homepage intent links and static Short preview cards that use only verified upload records or the channel fallback.

## Files and interfaces
- `src/lib/site-origin.mjs`: canonical path normalization.
- `public/scripts/compare-picker.js` and `src/pages/compare/index.astro`: URL hydration/sync, clipboard, and mailto controls.
- `src/pages/index.astro`: three intent links under hero search.
- `src/components/ShortPreview.astro` plus guide/compare route templates and upload data.
- Relevant tests for canonical normalization, query hydration, CSP, and generated static cards.

## Risks and safeguards
- Query parameters are client state only and must not enter canonical URLs.
- Only known catalog slugs and distinct tools may hydrate; preserve non-owned query parameters.
- Uploaded Short records are private in the current JSON data, so cards link to a record's Short URL only when its public URL is valid; otherwise use the StackPilot channel.
- Do not add dependencies, inline executable scripts, iframe/embed content, or HTML string injection; preserve CSP and affiliate approvals.

## Plan
1. Add failing regression tests for canonical normalization and compare URL-state behavior.
2. Implement minimal changes and run focused tests.
3. Review route canonical counts, robots/sitemap policy, CSP, link safety, and browser-facing semantics.
4. Run build and relevant tests; report actual results and Git/preview limitations.
