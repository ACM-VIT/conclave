# Dependency patches

`@mediapipe__tasks-vision@1.2.3.patch` removes the MediaPipe metrics logger, which reports to Google and has no upstream opt-out. The reasoning is in [ADR 0009](../docs/adr/0009-mediapipe-telemetry-is-patched-out.md).

- Keep MediaPipe telemetry off unless a product decision adds disclosure and consent.
- On a MediaPipe upgrade, port the patch and update the minified names in the negative control in `scripts/check-mediapipe-privacy.mjs` to match.
- After any change to the patch, run `pnpm check:mediapipe-privacy` (needs Chrome, or `CHROME_PATH`). CI does not run it.
