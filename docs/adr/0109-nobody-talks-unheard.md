# 0109. Nobody talks for a minute without being heard

- Status: Accepted
- Date: 2027-01-02

## Context

People talked on a muted microphone until somebody else told them (2027-01 user sweep, findings `meet-bar` and `web-everyday` 5). Google Meet tells them after a moment.

- A mute disables the microphone track and pauses the producer. The capture stays open, so an unmute is instant and the browser keeps its recording light on. A disabled track gives only zeros, so the sound has to come from somewhere else.
- A clone of the track has its own `enabled`. In Chrome and WebKit the clone hears while the original stays disabled, and no light changes, because the capture never stopped. Firefox turns its recording light off when every track of the device is disabled, and an enabled clone turns it on again ([`MediaManager.cpp`](https://searchfox.org/mozilla-central/source/dom/media/MediaManager.cpp)).
- A loud sound is not talk. Keyboards, music and the other people's voices out of the loudspeaker are all loud.

## Decision

1. **Listening to a muted microphone happens on a clone and stays on the device.** `openMicrophoneTap` makes the clone, gives it only to an analyser without an output, and stops it at the unmute. The clone is never published or recorded. The muted track and the paused producer are not touched.
2. **We never open a microphone to listen.** No open capture means no note. Firefox is left out, because its light must stay off while a person is muted. A call with nobody else in it and a page out of sight are not listened to either.
3. **Talk is a voice that glides and pauses.** `createTalkDetector` looks at the last two seconds every 100 ms and asks four questions: does RNNoise, which the call already ships, call it speech; is it louder than half of what the loudspeaker plays (`RTCRtpReceiver.getSynchronizationSources`); does it pause as speech does; does its pitch glide as speech does and held notes do not.
4. **The note comes once per talk.** It stays for six seconds and comes back after a minute without muted talk or after the next mute. A person who closes it does not see it again during that mute.

## Consequences

- A song with a voice and few instruments can set the note off once, because people sing with glides and pauses too.
- A person who talks at the same time as somebody else in the call is told later: after 7 seconds next to a voice that never stopped, against 2.6 seconds next to a quiet call.
- Listening costs about 1% of one core while the person talks (Chrome on an Apple laptop, whole browser with and without it) and 0.35 ms of the page's main thread per check.
- On a phone or computer that joined muted without opening the microphone, there is no note until the first unmute.
- Revisit when browsers ship the Media Session `voiceactivity` action for muted microphones everywhere.

## Alternatives considered

- **Media Session `voiceactivity`:** rejected for now. Browsers fire it only for a microphone muted through the browser itself, which not all of them support, and it does not tell music from talk.
- **A level threshold:** rejected. Typing and music are as loud as talk.
- **RNNoise alone:** rejected. It takes music with a melody for speech. Pitch alone took one of 40 typing recordings for speech. Together they took none.
- **The call's audio context and noise filter:** rejected. Both follow the sent track, which is silent, and the context runs at the device's rate while RNNoise needs 48 kHz.

## Code

- `apps/web/src/app/lib/microphone-tap.ts`: `openMicrophoneTap`
- `apps/web/src/app/lib/talk-detector.ts`: `createTalkDetector`
- `apps/web/src/app/lib/loudspeaker-level.ts`: `createLoudspeakerMeter`
- `apps/web/src/app/hooks/useMutedTalkNote.ts`
- `apps/web/test/talk-detector.test.ts`, `apps/web/test/muted-talk-note.test.tsx`
