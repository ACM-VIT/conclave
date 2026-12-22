# 0033. Keep VP8 picture IDs distinct across simulcast switches

- Status: Accepted
- Date: 2026-12-23

## Context

When a speaker becomes active, a receiver can move from 360p to 720p. Chrome can give both keyframes from the same capture the same VP8 picture ID. With `L1T1`, Chrome omitted the [TL0PICIDX field](https://www.rfc-editor.org/rfc/rfc7741#section-4.2). The [mediasoup 3.34.0 VP8 handler](https://github.com/versatica/mediasoup/blob/35242bca3a9362a3df3781ed53de2f8e0dc33626/worker/src/RTC/RTP/Codecs/VP8.cpp) rewrites picture IDs only when that field is present.

In a local call, the SFU forwarded two keyframes with picture ID 5317. Android kept decoding at 360p until the next keyframe. Replaying the 360p keyframe followed by the 720p delta frames in libvpx reproduced three damaged Android frames exactly at every sampled luma pixel.

## Decision

Request `L1T2` for every web VP8 webcam simulcast encoding, including the inactive top encoding at low quality. Chrome then supplies TL0PICIDX, so mediasoup can number pictures continuously across switches. Keep true single-stream cameras at `L1T1`.

## Consequences

The spatial resolutions, frame rate caps and bitrate caps stay the same. A receiver can now get half the frame rate when the SFU selects only the base temporal layer. Revisit this choice if mediasoup rewrites VP8 picture IDs without TL0PICIDX or if browser packetization changes.

## Alternatives considered

Requesting another keyframe can shorten visible damage but leaves the duplicate ID in the stream. Pinning a spatial layer sacrifices adaptation. Patching the worker would require maintaining a custom binary for each deployment target.

## Code

- `apps/web/src/app/lib/video-encodings.ts` (`buildWebcamSimulcastEncodings`)
- `apps/web/src/app/lib/webcam-codec.ts` (`produceWebcamTrack`)
- `apps/web/test/webcam-codec.test.ts`
