# 0011. The video quality harness measures against real browser behavior and calibrated floors

- Status: Accepted
- Date: 2026-11-22

## Context

`scripts/quality` drives headless Chrome publishers and receivers against a local SFU, samples presented frames with `requestVideoFrameCallback` (rVFC), reads `getStats`, shapes the network with CDP and scores the result. Chrome's timers, stats and callbacks have quirks that look like product failures if the harness takes them at face value, and the floors only mean something if they come from measured runs.

## Decision

Browser behavior the harness relies on:

- rVFC may coalesce notifications, and a busy sampler can miss callbacks, while `presentedFrames` shows the compositor kept presenting. Cadence gaps are normalized by `presentedFrames` unless the same source marker was seen repeating. Latency can only be joined for callbacks that ran, so callback matches set sample coverage, and temporal window coverage stops a sparse cluster from passing as a full-window distribution.
- Prefer `presentedFrames` over callback counts and decoder counters for decoded fps. rVFC sees what the compositor presented and `totalFreezesDuration` comes from the decoder, so freeze duration is the larger of the two.
- Chromium can keep zero-byte RTP placeholders marked `active`, or send a maintenance frame after an encoding is disabled. An encoding counts as live only when it is configured active and transmitting, while aggregate bandwidth counts every byte.
- Chromium rounds the nominal 426x240 low layer to 427x240.
- Chromium can briefly report the selected candidate pair as `in-progress` during a connectivity check while DTLS stays connected. That state counts as usable, and path identity, selection, transport state and advancing counters carry the proof.
- RTCStats ids are scoped to one peer connection, and Chrome reuses values such as `T01` in every browser process, so path ids are compared per endpoint.
- Chromium's outbound-rtp `bytesSent` is counted before the CDP upload queue, so the publisher's upload ceiling is proven from both receivers' fixed UDP paths instead.
- Timers can wake slightly early, and the transition ledger is bound to absolute epochs, so `sleepUntil` waits until the target epoch is really reached.
- The run establishes its full receiver topology before waiting for primary decode. Waiting first would leave a multi-receiver run at one receiver long enough to trigger the SFU's one-to-one producer handoff, so startup speed would decide which topology was measured.
- The visual metric toolkit keeps every dependency inside `createVisualMetricToolkit`, so its source can be serialized into `Page.addScriptToEvaluateOnNewDocument`.

Scoring and floors:

- The VP9 floor sits 0.60 points below the 89.10 to 89.80 band measured on exploratory runs, and the final contract needs five independent repetitions with harness-invalid runs rejected. The VP8 floor comes from stable runs at 88.82 to 88.89. A frozen, phase-incomplete 90.74 outlier was not used.
- SSIM and PSNR ceilings and the quality density target leave ranking headroom. The old .96 and 40 dB ceilings and the 0.48 density threshold scored visibly different VP8 and VP9 output the same once the atomic-frame sampler removed a comparison race.
- The three camera scenes weigh equally, so a callback stall that under-samples the hardest scene cannot make a damaged run look better.
- Crossing a product gate costs a fixed five points in the ranked score, so even a narrow miss shows after rounding, while severe misses stay bounded.

## Pristine latency calibration

On 2026-12-30, we measured the pristine profile at staging commit `de6d97b3e` on an Apple M5 Pro with 18 logical CPUs, macOS 27.2, Node 22.22.0, and headless Chrome 159.0.8154.113. Each room used fresh muted browsers, one publisher and one receiver, the 1280 × 720 synthetic camera at 30 fps, DPR 2, four seconds of stable warmup, and a 15-second measurement window. The production web build used `CONCLAVE_ALLOW_LOCAL_SFU_IN_PRODUCTION=1` at build and start. Join preflight returned the loopback SFU, and the measured media used loopback UDP. The build lock covered each room. The one-minute load average before each run ranged from 2.28 to 4.69.

```sh
node scripts/quality/run-headless-video-quality.mjs \
  --base-url http://127.0.0.1:49292 --profile pristine \
  --codec-scenario all-modern --receiver-count 1 --require-udp \
  --duration-ms 15000 --output-dir "$run_directory"
```

The SFU needs `SFU_WEBCAM_VP9_ENABLED=1` for the default VP9 path. Run the same command with `--codec-scenario native-compat` for the VP9-to-VP8 handoff. The ten alternating rooms (`i292-all-modern-01` through `05` and `i292-native-compat-01` through `05`) used schema 13 and measurement contract `c712c0a6f34f7970ac46b0d27c068e142e77c9d77b97700b6892b88ebd4e3786`.

Each ceiling is the highest valid room value across both scenarios, multiplied by 1.25 and rounded up to a whole millisecond. Each codec interval divides Chrome's cumulative codec time delta by its frame count delta. The mean weighs the nominal 500 ms intervals equally, the p95 uses nearest rank, and the maximum gates the slowest interval of each encoding or receiver.

| Metric | Five VP9 rooms, range (median) | Five VP8 rooms, range (median) | Old ceiling | New ceiling |
| --- | ---: | ---: | ---: | ---: |
| Capture to display p95, ms | 45.0 to 48.5 (45.1) | 44.3 to 46.2 (45.6) | 250 | 61 |
| Capture to display max, ms | 49.2 to 53.0 (50.4) | 48.6 to 114.7 (65.1) | 500 | 144 |
| Encode interval mean, ms/frame | 2.702 to 2.781 (2.750) | 2.795 to 3.212 (3.138) | 20 | 5 |
| Encode interval p95, ms/frame | 3.179 to 3.267 (3.214) | 3.600 to 3.867 (3.800) | 35 | 5 |
| Encode interval max, ms/frame | 3.219 to 3.387 (3.300) | 3.615 to 4.133 (3.867) | 75 | 6 |
| Decode interval mean, ms/frame | 2.774 to 2.864 (2.829) | 1.530 to 1.704 (1.629) | 12 | 4 |
| Decode interval p95, ms/frame | 3.246 to 3.404 (3.341) | 2.018 to 2.105 (2.055) | 22 | 5 |
| Decode interval max, ms/frame | 3.339 to 3.482 (3.381) | 2.064 to 2.158 (2.107) | 50 | 5 |

- **Capture to display.** The source timestamps each frame after drawing and just before `requestFrame`. The receiver joins the frame's marker to Chrome's compositor `expectedDisplayTime`. Measured jitter-buffer delay averaged 19.729 to 24.266 ms/frame, and presentation gaps clustered in steps of about 16.7 ms. These account for much of the typical delay. Each room matched all recorded presentation callbacks, representing 88.69% to 91.09% of presented frames and 99.44% to 99.77% of the window. The 114.7 ms VP8 sample had a matching marker and a callback 16.8 ms after its expected display time.
- **Codec timing.** Each scenario yielded 150 encode and 150 decode intervals with advancing counters on the bound streams. Intervals lasted 448 to 507 ms. Individual VP9 intervals measured 2.033 to 3.387 ms/frame for encode and 2.059 to 3.482 for decode. VP8 measured 1.267 to 4.133 for encode and 0.717 to 2.158 for decode. These are interval averages and can hide a single slow frame within an interval. Chrome reported codec implementation authority as `not-exposed`.
- **Sampler cost.** Source rendering took 0.3 to 0.6 ms at p95 with zero missed render deadlines. Receiver sampler main-thread work took 3.10 to 5.64 ms at p95, with at most 1.08% main-thread duty and no skipped or queued visual jobs. The display timestamp comes from Chrome's compositor and the codec times come from bound WebRTC counters, independent of the visual comparison's compute time.

All ten rooms produced valid evidence. All five VP9 rooms passed the full pristine gate. The five VP8 rooms passed the steady latency gates but missed the existing visual floor of 88, scoring 87.43 to 87.63, and flagged visible consumer-generation transitions during startup. `i292-native-compat-04` also missed both startup-to-target ceilings. The latency cohort includes those valid steady windows after the producer and consumer stabilized. The broadband, constrained, and poor profiles keep their current ceilings.

Replaying the ten reports with the calibrated limits passed all display and codec latency checks. Adding codec service time to one recorded interval per stream produced isolated encode and decode costs of 6.5 and 5.5 ms/frame. The old limits accepted every replay. The new maximum rejected each of the 20 slow variants while the mean and p95 gates still passed. A fresh one-receiver VP9 room passed the full gate with the calibrated ceilings.

Two follow-up rooms with two receivers fell outside the calibration cohort. The VP9 room was invalid because the passive receiver exceeded its frame observer overhead budget and recorded one negative capture-to-display sample. The native-compat room timed out before measurement because the publisher's VP8 simulcast settings, including `L1T2`, differed from the expected `L1T1` topology.

## Consequences

- A Chrome upgrade that changes any of these behaviors can invalidate runs, and the harness reports it as invalid rather than as a product regression.
- Lowering a floor needs new measured runs.
- The pristine latency ceilings describe the machine they were measured on. A slower or busier machine can miss them without a regression, so compare it with its own baseline run.

## Alternatives considered

- **Trusting callback counts or `bytesSent` directly:** rejected because both misreport under load or shaping.

## Code

- `scripts/quality/browser-fixture.mjs`: `handleVideoFrame`
- `scripts/quality/media-latency.mjs`: `summarizeCaptureToDisplayLatency`
- `scripts/quality/rtc-summary.mjs`
- `scripts/quality/dynamic-network-transition.mjs`: `selectedCandidatePairIsUsable`
- `scripts/quality/dynamic-network-runner.mjs`: `sleepUntil`
- `scripts/quality/run-headless-video-quality.mjs`
- `scripts/quality/profiles.mjs`
- `scripts/quality/scoring.mjs`: `linearScore`, `qualityDensityTarget`, `latencyScorePenalty`
- `scripts/quality/visual-metrics.mjs`: `createVisualMetricToolkit`
