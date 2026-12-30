# 0080. Android gives up audio focus for its own video

- Status: Accepted
- Date: 2026-12-30

## Context

Android has one audio focus. A video in Watch together plays in a WebView, and Chromium asks for that focus with a request of its own. There is no setting to stop it: androidx.webkit can only mute a page. The call then gets `AUDIOFOCUS_LOSS`, exactly as if another app had started, and Android removes the call's request for good. No `AUDIOFOCUS_GAIN` follows, also not when the video ends.

The app read every loss as "another call has the audio". It said so in a banner and refused to unmute, until the call ended. With the microphone on it asked for the focus again a few seconds later. That paused the video, and the paused player then paused it for the whole room.

Losing the focus does not silence a call. With a video or a music app playing, the call's player and its microphone kept running. What does stop the microphone is another call: a phone call, or an app that records a call itself.

## Decision

- A loss for good is not an interruption. The call gives the focus up and does not ask for it again until the next call.
- A loss for a while is an interruption until the focus comes back. Phone calls and most internet calls take it this way. The call does not ask for the focus in the meantime.
- After the call gave the focus up it hears nothing more about it, so it looks once a second for another call: the phone rings or is in a call, or an app records a call and it is not us.
- "Not us" comes from `AppOpsManager.isOpActive`. Android ends our recording operation while another app has the microphone, so it also answers who has it.

## Consequences

- A music app next to the call no longer shows the banner either, and the call no longer stops its music.
- On Android 9 and 10 `isOpActive` does not exist. After a video, a phone call is still noticed there, but an internet call in another app is not.
- iPhone is not touched. It has no audio focus, and CallKit reports other calls.

## Alternatives considered

- **Ask for the focus back when the video stops:** rejected. Chromium keeps the focus while a video is paused, and asking for it pauses a video that plays.
- **Compare the new focus owner with our own app:** rejected. Android does not tell an app who took the focus.
- **Count our own recorders:** rejected. mediasoup records with a recorder inside its native library that reports no start or stop.
- **Listen for recorder and phone mode changes:** rejected. The mode listener needs Android 12, and a look every second works the same on every version.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/CallAudioFocus.kt`: `CallAudioFocus`
- `apps/conclave-skip/Sources/Conclave/Skip/WebRTCClient+Android.kt`: `otherCallAudioChanged`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/CallAudioFocusTests.kt`
