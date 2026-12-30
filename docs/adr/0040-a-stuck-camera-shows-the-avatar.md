# 0040. A stuck camera shows the avatar

- Status: Accepted
- Date: 2026-12-29

## Context

On a weak download the server keeps the audio and stops the camera first. The web app then left the last picture of a person standing for as long as that lasted, often with a one-time tip on top. A dead face reads as a broken call, even when the voice is fine.

The native apps already treat a camera as stalled after 4 seconds without a decoded frame, and show the avatar.

Three facts shaped the web version:

- `requestVideoFrameCallback` is the only frame signal that works everywhere. In Chrome, WebKit and Firefox it fires for shown and for `display: none` videos, stops when frames stop, and survives a change of `srcObject`. `getVideoPlaybackQuality` counts nothing in Firefox, and `currentTime` keeps running without frames.
- It does not fire in a background tab.
- When a camera stalls, the client drops its stream and adds a new one, often one that is stuck too.

## Decision

A remote camera tile looks every 500 ms whether a new frame arrived.

- **8 looks in a row without a frame, 4 seconds:** the tile shows the person's avatar.
- **3 looks with frames, never 2 seconds apart:** the picture comes back. A short burst on a dead link does not bring it back for a moment, and a camera at one frame per second still returns.

The video element stays mounted and hidden, so the tile keeps its size and the frames that bring the picture back can be seen. The watch lasts as long as the person's camera is on and does not start over with a new stream, so a retried stream does not show a black tile. Time in a background tab does not count, and neither does a camera that the client pauses because its tile is out of view. A shared screen may stand still and is never hidden.

One-time tips, in the controls and in the chat, wait while any camera is stuck, while the connection is poor and while the call reconnects. A call set to audio only has no cameras to wait for. A tip that leaves this way is not used up.

This only changes what the tile shows. The download asks for the same layers as before.

## Consequences

- A picture can stand still for up to 4 seconds before the avatar comes, and returns 1 to 1.5 seconds after steady frames do. A camera with a frame every second or two stays on screen.
- How soon frames return is up to the server. Without ADR 0042 they may not return at all after a starved download.
- The pop-out window still shows the last picture.

## Alternatives considered

- **Pause the download of a weak camera in the client:** the server already drops it first, and a client that pauses has to guess when to resume. With a round trip of 400 ms a prototype kept both cameras off for the remaining 104 seconds on an open link.
- **Start the download estimate at 800 kbps instead of 4 Mbps:** no measured run gained from it.
- **Use the server's layer events:** a camera can also freeze on the sender's side or in the decoder, and only frames show all of these.
- **Unmount the video:** no frames could then tell the tile that the camera is back.

## Code

- `apps/web/src/app/lib/frozen-video.ts`: `watchForFrozenVideo`, `hasFrozenVideo`
- `apps/web/src/app/hooks/useFrozenVideo.ts`: `useFrozenVideo`, `useIsCallStruggling`
- `apps/web/src/app/components/ParticipantVideo.tsx`
- `apps/web/src/app/components/GridLayout.tsx`: `OverflowGalleryTile`
- `apps/web/src/app/components/ControlsBar.tsx`, `ChatPanel.tsx`: `isCallStruggling`
- `apps/web/test/calm-weak-video.test.tsx`
