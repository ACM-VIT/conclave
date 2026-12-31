# 0093. Mirror my video turns a camera preview back

- Status: Accepted
- Date: 2026-12-31

## Context

"Mirror my video" is one choice, but a phone shows a person's own picture through two kinds of view:

- In the call, the view draws the track that the others receive. That picture is not mirrored.
- In the lobby and in Settings before the camera is sent, the view is the camera preview of the system. `AVCaptureVideoPreviewLayer` on iPhone and CameraX `PreviewView` on Android mirror a front camera on their own.

The Android lobby flipped the preview when the choice was on, so the two flips cancelled out. The lobby showed a readable picture and the call a mirrored one, with the same choice.

## Decision

- A view of the sent track is flipped when the choice is on: `LocalVideoMirrorPolicy.mirrors`.
- A camera preview of the system is flipped when the choice is off: `LocalVideoMirrorPolicy.flipsSystemPreview`.
- A rear camera is never flipped, in either kind of view.
- On iPhone the view is flipped, not the capture connection. The connection does not exist until the camera starts, and each new camera input starts with the mirroring of the system again.

## Consequences

- The two rules look like opposites. A new preview of oneself has to use the one that fits its kind of view.
- The others always receive the picture as the camera sees it.

## Alternatives considered

- **Flip every view when the choice is on:** this was the fault in the Android lobby.
- **Set `isVideoMirrored` on the preview connection:** the setting is lost when it is made before the camera starts.

## Code

- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/MediaQualitySettings.swift`: `LocalVideoMirrorPolicy`, `LocalVideoMirrorPreference`
- `apps/conclave-skip/Sources/Conclave/Skip/LocalPreviewController.kt`: `applyMirrorChoice`
- `apps/conclave-skip/Sources/Conclave/Features/Lobby/LobbyPreviewCard+iOS.swift`: `LobbyPreviewVideo`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Settings/LivePreviewCard+iOS.swift`: `SettingsPreviewHostView.apply`
- `apps/conclave-skip/Tests/ConclaveTests/SET3VideoConnectionTests.swift`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/MirrorMyVideoPreviewTests.kt`
