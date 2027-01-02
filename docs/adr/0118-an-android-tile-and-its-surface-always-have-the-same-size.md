# 0118. An Android tile and its surface always have the same size

- Status: Accepted
- Date: 2027-01-02

## Context

Each video tile on the Android stage is a `SurfaceView` with its own render thread. Two rules of Android broke the picture in calls on 2027-01-02:

- **A `SurfaceView` without a size does not follow its window.** `updateSurface()` returns at once when the view is 0 × 0. In the small call window every tile except the one shown was laid out with no size. When the screen went off, the window's surface was destroyed, and those tiles did not notice. They kept a surface that belonged to a window that was gone. Back in the call they stayed black until that person turned the camera off and on, 4 of 4 times.
- **The system does not scale a buffer that was drawn with EGL from Java.** Its scaling mode is `FREEZE`: a buffer of another size than the surface is shown pixel for pixel from the top left corner. We asked for a surface of the size of the received picture (`setFixedSize`). That request takes effect at once, but the picture on the screen is still the old one. So every change of the received size showed the old picture in the corner of the tile, or blown up, until the next picture was drawn. At 3 pictures a second that was up to a third of a second, and with a network that drops it stayed. The same happened when the tile itself changed its size, for example when somebody left or the phone was turned.

## Decision

**The tile decides the size, and nothing else does.** The surface takes its size from the view. The received picture is scaled while it is drawn, so its size changes nothing outside the render thread.

**A tile always has a size.** In the small window the hidden tiles keep the size they have on the stage and lie beside the window, outside what can be seen. So each tile goes through the window's stop and start like the window itself.

**A tile keeps its last picture.** The render thread copies each frame into a texture of its own (`take`) and draws from that (`draw`). When a surface changes its size, Android asks for its content (`surfaceRedrawNeededAsync`), and the last picture is drawn again in the new size before the tile reports that it is done. There is no timer, and no frame has to arrive. A tile that shows nothing yet answers at once, so it never holds the window back. A new surface, or a camera that was turned off, forgets the picture, so nobody sees an old one.

## Consequences

- One more drawing step for each frame, at the size of the received picture, and one texture of that size for each tile: 3.7 MB for 1280 × 720.
- A small picture in a large tile is now scaled up by the tile's own render thread and not by the system.
- A decoded frame goes back to the decoder as soon as it is copied, before the swap.
- Tiles that can be zoomed are a `TextureView`. The system stretches their picture to the view, so they never had this fault, and they do not ask for a redraw.

## Alternatives considered

- **Build the surfaces again on return, or check them on a timer:** a second owner for something Android already does for every view that has a size.
- **Set the scaling mode through `ANativeWindow_setBuffersGeometry`:** needs a native library of our own, and an old picture would still be stretched to the shape of the new tile.
- **Keep the last decoded frame instead of a copy:** a hardware decoder and the camera hand out one texture at a time and wait for it to come back, so the video would stop.
- **Resize the surface only together with a picture of that size:** the tile's own size changes still leave the old picture in the corner.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/VideoHosts.kt`: `SurfaceVideoHost`
- `apps/conclave-skip/Sources/Conclave/Skip/VideoTileRenderer.kt`: `redraw`, `take`, `present`
- `apps/conclave-skip/Sources/Conclave/Skip/VideoRenderLoop.kt`: `take`, `draw`
- `apps/conclave-skip/Sources/Conclave/Core/Call/PipParamsPolicy.swift`: `PipStageLayoutPolicy.frames`, `isHidden`
- `apps/conclave-skip/Sources/Conclave/Skip/ui/call/stage/StageCanvas.kt`, `SlotView.kt`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/VideoRenderingTests.kt`, `apps/conclave-skip/Tests/ConclaveTests/PipWindowTests.swift`
