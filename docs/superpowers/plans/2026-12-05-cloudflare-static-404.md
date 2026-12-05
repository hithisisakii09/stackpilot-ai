# Cloudflare Static Assets 404 Handling

## Goal
Configure Cloudflare Workers Static Assets to serve Astro's generated `404.html` for missing paths, without changing the current private-preview host or production controls.

## Files and interfaces
- Add root `wrangler.jsonc` with the static asset directory set to `dist` and `assets.not_found_handling` set to `404-page`.
- Extend `tests/phase-22-qa-hardening.test.mjs` to assert the config points to `dist`, selects `404-page`, and Astro's `src/pages/404.astro` source exists.
- Leave `astro.config.mjs` unchanged if its existing static output configuration and build emit `dist/404.html`.

## Risks and release gates
- This only configures Wrangler; it does not deploy, switch hosts, or change visibility.
- Do not edit package manifests or SQL migrations.
- Verify with a focused RED/GREEN test, `npm.cmd run build`, `node --test tests/*.test.mjs`, `dist/404.html`, and a clean diff before committing and pushing a PR branch.
