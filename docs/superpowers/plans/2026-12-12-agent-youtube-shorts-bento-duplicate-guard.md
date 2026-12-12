# Agent 3B Bento Refresh and Duplicate Protection

## Scope

Harden YouTube Shorts target history handling and refresh the rendered vertical card style to the requested Luminous Bento palette. Preserve the existing zero-cost Gemini fallback and CI-gated PR auto-merge workflow. No live video upload, new dependency, package manifest, lockfile, migration, or main-branch change.

## Plan

1. Add tests for skipping an uploaded slug even if upload history changes while AI generation runs, and rejecting duplicate slugs in stored upload history.
2. Add a final duplicate guard before rendering/upload and enforce unique `targetSlug` values in upload-history validation.
3. Replace the renderer's dark Executive Slate frame with pearl/slate Bento cards, navy type, teal accents, and `StackPilot AI · stackpilotai.app` branding while retaining HTML escaping and fixed video dimensions.
4. Ensure sanitized AI failure reports are written to the GitHub step summary even when the publisher exits nonzero.
5. Run the focused tests, requested full test suite and build; inspect workflow and history integrity; report exact CI/PR state where available.

## Interfaces and risks

- A duplicate discovered after AI generation returns `no_eligible_targets` without rendering or calling YouTube.
- `validateShortsUploads()` rejects duplicate target slugs to protect the persisted source-of-truth JSON.
- HTML remains escaped; dimensions remain 1080 by 1920; ffmpeg and dependency count are unchanged.
- Agent workflow auto-merge stays CI-gated and configured on its unique run branch. No merge is performed by this session.

## Release gates

- The two existing upload slugs remain represented once in the history JSON.
- Build and all Node tests pass before claiming green verification.
- The current GitHub CLI is unauthenticated, so remote PR/check status may remain unverifiable; do not infer success from the workflow source.

## GSTACK REVIEW REPORT

- Duplicate detection is checked after AI and before any external video upload.
- The visual refresh introduces no external assets, scripts, user input sinks, paid calls, or dependencies.
- Sanitized provider diagnostics are surfaced in the Actions summary on failures; raw provider response content remains excluded.
- Auto-merge remains gated by required PR checks and stays on the workflow's generated development branch.
