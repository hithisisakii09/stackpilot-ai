# Phase 22: Live QA Hardening, Custom 404, Empty-State UX & Embedded Radial Cost Graphs

**Date:** 2026-11-29  
**Branch:** `feat/phase-22-qa-hardening-compare-graphs`  
**Base:** `origin/main` (`ba3132e`)

## Scope & Files
1. `public/scripts/luminous-bento.js`
   - Duplicate A=B guard in `initRadialMatrix`: track which `<select>` changed (`selA` vs `selB`) and auto-switch the other `<select>` to the next distinct tool in the same category.
   - Zero-quote (`$0` vs `$0`) neutral status message in `initRadialMatrix` (`"Enter vendor seat quotes above to compare 12–36 month spend"`).
   - `initSoftwareDirectoryFilter`: toggle `emptyEl.hidden = visible > 0` and wire `#software-reset` click to clear `#software-search`, reset `activeCat = 'All'`, update `aria-pressed` on `[data-filter-cat]`, remove `?q=` via `window.history.replaceState` inside `try/catch`, and re-run `applyFilter()`.
   - `initCompareWidgets()`: initialize every `[data-compare-widget]` on `/compare/*` pages using `textContent` and DOM/SVG style updates (0 `innerHTML`).
2. `src/pages/software/index.astro` + `public/styles/executive-theme.css`
   - Add `<div id="software-empty" class="bento-tile empty-state" hidden>` with `"No matching platforms found"`, hint, and `<button id="software-reset" type="button">Reset filters</button>`.
3. `src/pages/404.astro` + `src/lib/release-preflight.mjs` + `scripts/browser-acceptance.mjs`
   - Branded Luminous Bento 404 page with `<meta name="robots" content="noindex, nofollow" />`, `<h1>Page not found</h1>`, and primary links to `/`, `/software/`, `/compare/`, `/tools/`.
   - Recognize `404.html` (`/404.html`) as an expected `noindex` error route in `auditStaticRoutes` (`src/lib/release-preflight.mjs`) and `scripts/browser-acceptance.mjs`.
   - Keep `public/sitemap.xml` at 59 public URLs (never include `/404`).
4. `src/components/CompareCostWidget.astro` + `src/pages/compare/[slug].astro`
   - Reusable Luminous Bento interactive radial cost-share widget (`toolAName`, `toolBName`, `category`) with Seats (1–100, default 15), Quote A ($0–$250, default 45), Quote B ($0–$250, default 30), Horizon (12/24/36), concentric SVG arcs, live delta readout, and planning-quote disclaimer.
   - Mounted on `src/pages/compare/[slug].astro` (which builds all 16 legacy + extended `/compare/*` routes) with `<script type="module" src="/scripts/luminous-bento.js"></script>`.
5. `public/images/hero-bento-prisms.svg` & `public/images/briefings-backdrop.svg`
   - Richer multi-stop frosted-glass gradients, specular edge highlights, metallic orbital rings, and crisp depth shadows (< 15 KB each, pure SVG, zero external URLs).
6. `tests/phase-22-qa-hardening.test.mjs`
   - Unconditional source/public checks + `existsSync(distDir)`-guarded built output checks.

## Risks & Release Gates
- **Gate:** `404.html` must pass `release-preflight.mjs` (`auditStaticRoutes`) and `browser-acceptance.mjs` (`noindex` check) without weakening any public/private route checks.
- **Gate:** Zero `innerHTML` in `public/scripts/luminous-bento.js`, zero external URLs, `migration-crlf=0`, zero new npm dependencies, `sitemap.xml` stays at 59 URLs.
- **Gate:** `axe` WCAG AA contrast >= 4.5:1 on all normal-size text/links, no `opacity: 0` on `.reveal` or dynamic results.
