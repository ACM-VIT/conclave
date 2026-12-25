# 0045. Android negotiates a silent audio section before its first producer

- Status: Accepted
- Date: 2026-12-23

## Context

Every RTP packet carries header extensions, such as the layer id and the camera orientation, under small numeric ids. The SFU can read them only if the ids it was told match the ids in the packets.

`com.mediasfu:mediasoup-client:1.0.10` bundles libmediasoupclient 3.4.0. That version works out the ids once, from a probe offer that holds audio and then video, and reports those ids for every producer. libwebrtc numbers the real offer by what comes first in it. The two agree only when audio comes first:

| Extension | Told to the SFU | In the packets, camera first |
| --- | --- | --- |
| Media id | 4 | 9 |
| Layer id | 5 | 10 |
| Repaired layer id | 6 | 11 |
| Camera orientation | 13 | 3 |

Someone who joins with the camera on and the microphone off hits the mismatch. One layer still arrives, because the SFU finds it by SSRC, but the picture is sideways. Three layers never arrive, because the SFU can only find them by layer id.

## Decision

Before the first real producer, each Android send transport produces one silent, inactive audio track and closes it at once. libmediasoupclient keeps the first media section when its producer closes, so the ids stay fixed for the life of the transport.

`onProduce` answers for the silent producer itself, so the SFU never sees it. The SFU does not need it: only the numbering inside the phone's own offer matters. A real producer would also show up in the room as a muted microphone that the person never turned on.

The transport's connect message waits until the silent section is closed. If the transport connects while that section is open, WebRTC prepares the recorder, which fails without the microphone permission.

If the silent section fails, the camera is still published, with one layer, and `media.silentAudioFailed` is recorded. The camera stays at one layer for the life of that transport: the code that switches between one and three layers does not run on a transport that cannot send three.

## Consequences

- The camera works the same with the microphone on, off or not allowed.
- In the failure case viewers on weak links get no smaller picture, a portrait picture is sideways, and the camera keeps the bitrate limit it was published with.
- Every send transport negotiates one extra section, on the phone only.
- Revisit this when the Android library takes its ids from the real offer. Then delete the silent section.

## Alternatives considered

- **Fork the Android library:** the right fix, but it means building and shipping our own libwebrtc bundle.
- **Correct the ids before telling the SFU:** the library does not expose the offer or the sender in `onProduce`, so we would have to hard-code libwebrtc's numbering.
- **Start the real microphone first, muted:** needs the microphone permission from someone who only wants the camera.
- **Do the same on iPhone:** not needed. Its libmediasoupclient 3.5.0 reads the ids from each real offer. They matched the packets in local calls with the camera first and with the microphone first.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `SendSessionListener.negotiateAudioFirst`, `SendSessionListener.canSendLayers`, `produceWebcamVideo`, `evaluateWebcamTopologyTransition`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/VideoProducerRefreshTests.kt`: `aCameraProducedFirstFollowsOneSilentAudioSectionTheSfuNeverSees`, `aCameraStillPublishesOneLayerWhenTheSilentAudioSectionIsRejected`
