# Headless video-quality harness

Measures what receivers actually decode, through the real web client and SFU. Why it measures this way: [ADR 0011](../../docs/adr/0011-video-quality-harness-measures-against-browser-behavior.md).

Start the web app and SFU locally, then run one of the `quality:video*` scripts in the root `package.json`. `CONCLAVE_QUALITY_WEB_URL` overrides the default `http://localhost:3000`. Reports go to `artifacts/video-quality/`. Flags and env overrides are parsed in `run-headless-video-quality.mjs`; gates live in `profiles.mjs`. Harness unit tests: `pnpm test:quality-harness`.

- Use the `:repeat` scripts before any codec or bitrate decision. One run's scheduler noise looks like a product change.
- `quality:video:asymmetric` throttles only the viewer. It catches sender-side changes that drop the low layer a constrained receiver needs.
- Calibrate codecs and floors only with `--require-udp`. Runs without it are for TURN and TCP reliability and never compare with UDP baselines.
- The capture-to-display ceilings in `profiles.mjs` are provisional. Lower them only with at least five valid schema-13 rooms per codec and profile.
- After any change to the measurement contract (`measurement-contract.mjs`), recalibrate floors from at least five valid rooms per codec, and keep older reports separate.
