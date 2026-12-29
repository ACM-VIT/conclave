# 0009. MediaPipe telemetry is patched out of the vendored bundle

- Status: Accepted
- Date: 2026-11-22

## Context

The vendored `@mediapipe/tasks-vision` bundle that powers background effects ships a usage logger that reports to Google. Conclave patches it out, and `scripts/check-mediapipe-privacy.mjs` proves in Chrome that no reporting request leaves the page.

## Decision

The privacy check runs real segmentation with both the unmodified and patched bundles. Chrome intercepts reporting requests before they leave the page. The upstream bundles must attempt to report and the patched bundles must stay silent.

pnpm applies the same patch to package aliases. The check uses `pnpm patch --offline --ignore-existing` to extract the installed version from the local store. A temporary copy of the lockfile under `node_modules/.pnpm` keeps pnpm's patch state separate from the developer's workspace.

## Consequences

- A MediaPipe upgrade can change the minified names in the patch without requiring a change to the check.

## Alternatives considered

- **Blocking the reporting host with CSP only:** rejected because the check would not prove the logger is disabled.

## Code

- `scripts/check-mediapipe-privacy.mjs`
- `package.json`: `check:mediapipe-privacy`
