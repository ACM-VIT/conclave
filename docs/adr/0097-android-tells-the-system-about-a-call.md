# 0097. Android tells the system about a call

- Status: Accepted
- Date: 2027-01-01

## Context

Android did not know that a Conclave call was a call. A phone call only took the audio focus away, and watches, cars and headsets had no call to hang up or mute. The iPhone has had this since CallKit.

Core-Telecom registers an app's own call with the system. It also chooses the audio route, and the app already has code that does. Two owners of one route answer each other's changes, and a loop of that kind froze and crashed the iPhone app once.

Three facts about Telecom shaped this. They come from the Android 13 to 16 sources.

- While it has an active call, Telecom holds a locked audio focus and sets the audio mode itself. An app that also holds focus gets a loss from its own call.
- When a phone call ends, Telecom does not take an app's call off hold.
- While an app's call is still held there, neither the focus nor the audio mode shows that the phone call ended. The only direct way to ask needs a permission that shows a prompt.

## Decision

**One type owns the registration.** `SystemCall` has six states, and each state says who owns the audio.

| State | Who owns route, mode and focus |
| --- | --- |
| `Absent` | the app, with the code it had before |
| `Registering` | nobody, what is set stays set |
| `Active`, `Held` | the system |
| `SteppedAside`, `Over` | nobody |

Everything runs on the call audio thread, so `CallAudioRouter` reads the state without a race.

**The system hears of a call when it is joined.** The registration starts beside the call, never before it, and nothing waits for it. If it is refused, fails or is not there, the state is `Absent`. Someone who joins while a phone call is on is not registered, because that would put the phone call on hold.

**The app gives everything up first.** It releases its focus before it registers. When the system has the call, the app clears its communication device and its audio mode.

**Only a choice asks for a route.** While the system owns the route, each choice by the person has a number, and a number is asked for once. A route event can only be shown: `AudioRouteOwner.followSystemRoute` adopts the system's route and never sets one.

**A phone call makes the app step out.** When the call is put on hold and a phone call is on, the app hangs up its system call and keeps the Conclave call on hold. It asks for audio focus and accepts a late answer. The answer comes when the last other call is over. Then the app registers again and takes the call off hold. A hold without another call, for example from a car, stays registered until the car or the Resume button ends it.

**On hold, nothing is sent and nothing is heard.** The microphone goes through the mute the app already has, so others see it, and the capture is shut as well. A shared screen stops sending its picture, also when the share starts or is renewed during the hold. Received audio and the page of a shared activity are silent. Afterwards an open microphone opens again and a muted one stays muted. A host who mutes the person wins, during the hold or right after it.

**The last press on a watch wins.** The system tells the app once, so an unmute that comes while the mute is still on its way waits for it and then opens the microphone. Another mute on the watch takes the waiting unmute back. The app answers on another thread, so an unmute it reports before it has handled the watch's newer mute is an older answer and changes nothing.

**Hanging up is the Leave command.** A watch sends the same command as the notification's button. A system call that ends is forgotten in the same step, so nothing can end it twice.

**No new kind of foreground service.** The app's own service and its CallStyle notification stay as they are. The registration is kept out of the phone's call list.

## Consequences

- The manifest gains `MANAGE_OWN_CALLS`, a normal permission without a prompt.
- The system decides the first route and what happens when a headset comes or goes. Bluetooth works without the Bluetooth permission.
- While the system has the call, other audio focus requests are refused or delayed. WebView plays on with a delayed answer since version 150. An older one could pause the video of Watch together for everyone, so a phone with an older WebView does not register its calls and keeps the audio code it had.
- The library offers no way to show the app's own mute on a watch. A mute from a watch is taken over, and only the watch or the person undoes it. After a phone call only the person can, because Android reports "not muted" on its own when a call is answered or ends.
- A call in another app that does not use Telecom no longer pauses Conclave, because that app cannot get the focus.

## Alternatives considered

- **Stay registered during the phone call and offer only the Resume button:** rejected. The call would not come back by itself.
- **Ask the system to make the call active until it agrees:** rejected. It agrees at once and puts the phone call on hold.
- **Keep `setCommunicationDevice` next to Telecom:** rejected. That is the loop described above.
- **A `phoneCall` foreground service:** rejected. It needs a declaration on Google Play, and the app's own service already keeps the call alive.

## Code

- `apps/conclave-skip/Sources/Conclave/Skip/SystemCall.kt`: `SystemCall`, `SystemCallState`
- `apps/conclave-skip/Sources/Conclave/Skip/SystemCallLine.kt`: `CoreTelecomLine`, `SystemCallRoute`
- `apps/conclave-skip/Sources/Conclave/Skip/OtherCalls.kt`: `OtherCalls`
- `apps/conclave-skip/Sources/Conclave/Skip/CallAudioRouter.kt`: `authorityChanged`, `askSystem`
- `apps/conclave-skip/Sources/Conclave/Core/Call/AudioRouteOwner.swift`: `followSystemRoute`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `unmuteOnceSettled`
- `apps/conclave-skip/Tests/ConclaveTests/Skip/SystemCallTests.kt`, `CallHoldTests.kt`
