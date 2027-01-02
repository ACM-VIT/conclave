# 0109. Nobody talks for a minute without being heard

- Status: Accepted
- Date: 2027-01-02

## Context

People talked on a muted microphone, or on one that gave no sound, until somebody else told them (2027-01 user sweep, findings `meet-bar` and `web-everyday` 5). Google Meet tells them after a moment.

- A mute disables the microphone track and pauses the producer. The capture stays open, so an unmute is instant and the browser keeps its recording light on. A disabled track gives only zeros, so the sound has to come from somewhere else.
- A clone of the track has its own `enabled`. In Chrome and WebKit the clone hears while the original stays disabled, and no light changes, because the capture never stopped. Firefox turns its recording light off when every track of the device is disabled, and an enabled clone turns it on again ([`MediaManager.cpp`](https://searchfox.org/mozilla-central/source/dom/media/MediaManager.cpp)).
- A loud sound is not talk. Keyboards, music and the other people's voices out of the loudspeaker are all loud.
- A dead headset, a headset with its own mute switch and a microphone muted in the system give samples that are exactly zero, or a `muted` track. A working microphone does not: recordings of rooms at -60, -72 and -84 dBFS, and one of single least significant bits, came out of Chrome's own processing without one zero sample.
- On an iPhone a phone call or Siri mutes the microphone and interrupts every audio context. WebKit does not always start them again by itself.
- Firefox may ask for permission again for a microphone other than the one in use. `permissions.query` cannot tell beforehand: it answers "granted" after a one-time permission too ([bug 1609427](https://bugzilla.mozilla.org/show_bug.cgi?id=1609427)).
- A headset plugged in during a call was ignored. Chrome keeps an open "default" microphone on the device that was the default when it opened, and ends the track only when that device goes ([`media_devices_manager.cc`](https://source.chromium.org/chromium/chromium/src/+/main:content/browser/renderer_host/media/media_devices_manager.cc)). Its `default` entry names the current device by `groupId`. WebKit has no such entry and lists the system's device first. Speakers on the system default move by themselves in every browser.

## Decision

1. **Listening to a muted microphone happens on a clone and stays on the device.** `openMicrophoneTap` makes the clone, gives it only to an analyser without an output, and stops it at the unmute. The clone is never published or recorded. The muted track and the paused producer are not touched. When the call's noise filter runs, the tap listens in its audio context, which runs at the 48 kHz RNNoise needs. Otherwise it opens its own without an output. It wakes the context after an interruption.
2. **We never open a microphone to listen.** No open capture means no note. Firefox is left out, because its light must stay off while a person is muted. A call with nobody else in it, a page out of sight and a mute whose note was closed are not listened to either: the clone and our own context are closed, and listening starts from nothing afterwards.
3. **Talk is a voice that glides and pauses.** `createTalkDetector` looks at the last two seconds every 100 ms and asks four questions: does RNNoise, which the call already ships, call it speech; is it louder than half of what the loudspeaker plays (`RTCRtpReceiver.getSynchronizationSources`); does it pause as speech does; does its pitch glide as speech does. Held notes do not glide, and the thumps of a desk under a keyboard jump about more than twice as far.
4. **The note comes once per talk.** It stays for six seconds and comes back after a minute without muted talk or after the next mute. A person who closes it does not see it again during that mute. Only the unmute resets both, not another microphone or a reconnect.
5. **A live microphone is reported when it gives nothing at all.** `watchSilentMicrophone` reports five seconds of exact zeros, or two seconds of a `muted` track, and takes the report back at the first sound, or when the browser no longer lets us listen. A quiet person is never reported. The notice opens the microphone picker in Settings. Closing it counts for that microphone until it gives sound or the person mutes.
6. **A noise gate is not a fault.** Some microphones and noise filters cut the pauses between words to zero. A microphone that came back from three short silences within 30 seconds is reported only after a minute of silence, or after twice the longest silence it came back from since. Three coughs behind a headset's own mute button, minutes apart, do not count as a gate.
7. **Without a pick, the microphone follows the system.** At a `devicechange`, `settleMicrophone` in `useMeetMedia` compares the open track with the system's device and opens the microphone again when they differ. It moves once per system change, so a browser that reports another device than it opened cannot start a loop. A muted microphone moves and stays muted. The new track stays disabled until the sender has taken it, so a mute pressed meanwhile is never overtaken. Devices that changed between Join and being let in are handled on entry.
8. **A pick stays until the person changes it.** A device that appears is offered by name for 20 seconds. Accepting moves the microphone and the speaker, each only if the person had picked one, and the speaker only if it is part of the same device (`groupId`). Nothing is offered to a person who follows the system.
9. **An unplugged pick is a pause, not a new choice.** The call goes on with the system's device and takes the pick again when it is back, unless the person chose something else meanwhile. Until it has opened, every device change tries again. A muted person whose microphone goes gets the system's one opened muted, because without an open one nobody could tell them that they talk on mute. Speakers already did this.
10. **Firefox gets the offer instead of the move.** That also holds for a pick that is back. A muted person gets no other microphone there until they unmute. A question nobody caused is worse than an offer. Only an unmuted person whose microphone is gone may be asked, because nobody hears them until they answer.

## Consequences

- A song with a voice and few instruments can set the note off once, because people sing with glides and pauses too.
- A person who talks at the same time as somebody else in the call is told later: after 7 seconds next to a voice that never stopped, against 2.6 seconds next to a quiet call.
- Listening costs about 1% of one core while the person talks (Chrome on an Apple laptop, whole browser with and without it) and 0.35 ms of the page's main thread per check.
- On a phone or computer that joined muted without opening the microphone, there is no note until the first unmute.
- A person with a noise gate who listens for more than a minute can see the notice once without a fault. Each time it takes at least twice as long.
- A headset that sends faint noise while its own switch is on mute cannot be told from a quiet room and is not reported.
- A person who joins with a noise gate and says nothing for five seconds sees the notice until their first word.
- A device change that arrives during a reconnect or while another one is handled is looked at afterwards. Before, it was dropped.
- Revisit when browsers ship the Media Session `voiceactivity` action for muted microphones everywhere.

## Alternatives considered

- **Media Session `voiceactivity`:** rejected for now. Browsers fire it only for a microphone muted through the browser itself, which not all of them support, and it does not tell music from talk.
- **A level threshold:** rejected. Typing and music are as loud as talk.
- **RNNoise alone:** rejected. It takes music with a melody for speech. Pitch alone took one of 40 typing recordings for speech. Together they took none, also after Chrome's own processing of the microphone.
- **The call's noise filter as the ear:** rejected. It follows the sent track, which is silent. Only its audio context is shared.
- **The audio context for the call's sounds:** rejected. It runs at the device's rate while RNNoise needs 48 kHz, and it sleeps when nothing plays.
- **Following the system by opening a microphone at every `devicechange`:** rejected. Cameras and screens raise the event too, and every opening is a short gap in the person's voice.
- **Moving a person who picked a device to the new one:** rejected. A monitor or a dock with a microphone would take the call away from the headset they chose.

## Code

- `apps/web/src/app/lib/microphone-tap.ts`: `openMicrophoneTap`
- `apps/web/src/app/lib/talk-detector.ts`: `createTalkDetector`
- `apps/web/src/app/lib/loudspeaker-level.ts`: `createLoudspeakerMeter`
- `apps/web/src/app/hooks/useMutedTalkNote.ts`
- `apps/web/src/app/lib/silent-microphone.ts`: `watchSilentMicrophone`
- `apps/web/src/app/hooks/useSilentMicrophone.ts`
- `apps/web/src/app/hooks/useMeetMedia.ts`: `settleDevices`, `settleMicrophone`, `switchMicrophone`
- `apps/web/src/app/lib/device-changes.ts`
- `apps/web/test/in-call-device-changes.test.tsx`, `apps/web/test/talk-detector.test.ts`, `apps/web/test/muted-talk-note.test.tsx`, `apps/web/test/silent-microphone.test.tsx`
