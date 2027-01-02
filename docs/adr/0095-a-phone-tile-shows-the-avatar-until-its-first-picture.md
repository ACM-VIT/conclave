# 0095. A phone tile shows the avatar until its first picture

- Status: Accepted
- Date: 2027-01-01

## Context

The phones show the call right after the press ([ADR 0075](0075-a-join-starts-before-the-click-and-shows-before-media.md)). Media comes a moment later, so every camera that is on was a plain black tile until its first picture was decoded and drawn. That moment used to hide behind the joining screen.

The web app shows the avatar while a person's camera is on and no stream has arrived. The phones already had the same avatar cover for a stuck camera ([ADR 0040](0040-a-stuck-camera-shows-the-avatar.md)), but a camera counts as stuck only after four seconds.

Two facts about the platforms shaped this:

- **iPhone:** `RTCMTLVideoView` does not say when it has drawn. It reports the size of a picture when the picture arrives, once for every time the view is added to a track. The picture is drawn and shown by later screen refreshes, so taking the avatar away on that report would show black for a moment.
- **Android:** a tile without a track has no video surface at all, so a lost track leaves nothing on the tile. On the iPhone the own tile keeps its view, and with it the last picture, while the camera restarts.

## Decision

Every person on the stage has one `TilePicture`. It says whether the tile still waits for a picture. The waiting starts when the camera goes on, and starts again when a camera loses its track. It ends when a tile has drawn a picture. While it lasts, the tile shows the avatar of a stuck camera, in the same size and place as for a camera that is off.

- **It belongs to the person, not to the tile or the track.** A tile that moves between grid and stage, and a track that is replaced by another one, do not start the wait again.
- **It counts turns.** Turning the camera off or losing the track begins a new turn. The tile then attaches the track again and forgets the old picture, and a report from an earlier turn is ignored. Without this, a camera turned off and on within one screen update would keep its track, never report again and stay an avatar.
- **iPhone:** the wait ends three refreshes at 30 per second after the first picture arrived. The timer runs once and only while a tile waits.
- **Android:** the wait ends when the first buffer was handed to the screen, which the renderer already reported for tiles with their own surface. Tiles that use a texture report it too now.
- **Android asks for one more frame.** A tile's surface is made just before a frame is drawn, and the avatar on top leaves nothing to redraw. Without that frame the picture waited for something else on the screen to move, which took up to eight seconds.
- The own iPhone tile does not wait again when only its track is gone, because it still shows the last picture.
- The small call window on Android follows the same rule. The one on the iPhone already waited for a picture of its own.

A shared screen has no such wait.

**The end of a pause shows the picture at once.** A camera the app or the server has paused counts as stuck, and that was only looked at again every two seconds. So after coming back to the app the avatar covered a running picture for 1.3 to 3.7 s. Each place that changes a pause now takes the cover away when the last one ends (`showPictureAfterPause`): the server's events, its answer to a request, and the app's own policy, and the four seconds start again. Coming back also asks for the pictures first and checks the rest of the call after that. If no picture follows, the last one stays for up to four seconds, as for any stuck camera.

## Consequences

- One state change per wait. Nothing runs for each frame.
- On the iPhone the avatar stays up to a tenth of a second longer than needed. The number of refreshes is a margin and not a report from the system.
- A tile that is built anew for a camera that was already seen, for example after a return from the overflow tile, can still be black until its next picture.
- The small window over an open panel on Android has a `TilePicture` of its own. Its surface is new each time a panel opens, so the person's picture on the stage says nothing about it.

## Alternatives considered

- **Take the avatar away when the picture arrives:** shows black until the view has drawn.
- **Put the avatar behind a video view that is clear until it draws:** the avatar would show beside a picture that does not fill its tile.
- **Start with `isReceivingFrames` off:** that value comes from a check every two seconds, and it would cover a picture that is already there.
- **Remember it for each track:** a replaced track would flash the avatar over the last picture.

## Code

- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageStores.swift`: `TilePicture`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/Stage/StageLiveRenderers+iOS.swift`: `TileAvatarCover`, `StageVideoSurface.Coordinator`, `FirstPictureWatch`
- `apps/conclave-skip/Sources/Conclave/Skip/VideoHosts.kt`: `onPicture`
- `apps/conclave-skip/Sources/Conclave/Skip/VideoRenderer.kt`: `ShownPictureTurn`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/SlotView.kt`: `StageLiveVideo`
- `apps/conclave-skip/Sources/Conclave/Skip/PipContent.kt`: `NativePipOverlay`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/CallRoot.kt`: `StageMiniTileVideo`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/WebRTCClient.swift`, `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `showPictureAfterPause`
- `apps/conclave-skip/Tests/ConclaveTests/TilePictureTests.swift`, `CallShownBeforeMediaTests.swift`; `apps/conclave-skip/Tests/ConclaveTests/Skip/VideoRenderingTests.kt`, `PipContentBridgeTests.kt`, `ReceivedMediaThreadTests.kt`
