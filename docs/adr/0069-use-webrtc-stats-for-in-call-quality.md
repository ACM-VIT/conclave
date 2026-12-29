# 0069. Use WebRTC stats for in-call quality

- Status: Accepted
- Date: 2026-12-29

## Context

Chrome's Network Information API can keep its last HTTP network estimate after WebRTC has recovered. In two local Chromium calls, the viewer's download reopened and the camera briefly returned to 1280 px. Chrome then reported `3g` and 900 to 1050 ms. WebRTC measured single-digit round trips and no loss, but the app asked the SFU for a 320 px camera layer.

## Decision

Use WebRTC quality and emergency signals for each direction once that direction has measurements. Use the browser estimate before those measurements arrive. When WebRTC already rates a direction poor but has not measured its packet loss yet, a browser emergency hint still counts, because loss takes two samples, about 4 seconds, and a truly weak link would leave emergency mode for that time. In a joined call, a camera settings change uses the requested camera quality and the live publish profile. Keep `saveData` as a user preference during the call. Keep the browser estimate available for decisions about HTTP loads.

For browsers that support the Network Information API, a visible camera with a good consumer score can probe a higher layer once receive stats are available and the call has no receive continuity risk. The probe keeps its existing time limits and data saver check. The original browser support boundary preserves the probe behavior on browsers without the API.

The SFU still determines which layers fit the listener's link. The client must ask for a higher layer before the SFU can send it.

On mobile browsers without Network Information, use the mobile startup fallback before joining. After joining, selecting a camera preset uses that preset even when the browser has no network estimate.

## Code

- `apps/web/src/app/hooks/useConnectionQuality.ts` selects the quality and emergency signals for each direction.
- `apps/web/src/app/lib/connection-quality-policy.ts` limits `hasBrowserMediaEmergencyEvidence` to directions without WebRTC measurements.
- `apps/web/src/app/hooks/useMeetMediaSettings.ts` applies camera settings in `applyCameraBaseQuality`.
- `apps/web/src/app/hooks/useMeetMedia.ts` and `apps/web/src/app/hooks/useMeetSocket.ts` use those signals when creating media tracks and consumers.
- `apps/web/src/app/meets-client.tsx` sets `browserAllowsFairWebcamLayerRecovery` from receive stats and continuity risk.
- `apps/web/test/connection-quality-recovery.test.tsx` covers recovery and startup emergency in both directions, and Data Saver.
