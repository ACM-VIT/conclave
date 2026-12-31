# 0075. A join starts before the click and shows before media

- Status: Accepted
- Date: 2026-12-30

## Context

A click on Join took about 5 s to show the call. Most of it was waiting for one short request after another: the web app asked each SFU how it was, asked for a place, signed a token, the page opened a socket, joined, asked for one transport, then the other, connected them, and published the microphone and then the camera. The call appeared after all of it. A brand animation with a minimum length hid the wait and added to it.

At a trip time of 45 ms the calls add up to more than the work. Fewer trips, doing them at the same time, and doing them before the click are the only ways to be fast.

## Decision

**One question to the SFUs.** The join route sends one request to every SFU: find the room, or hold a place for it, and say what the router can do. The first usable answer wins. All SFUs read one registry and holding a place is atomic, so any answer is the right one. This replaces picking an SFU by latency band and a hash of the code: the first to answer is the closest that is not busy.

**The join answer carries the transports.** A page that asks for them gets both transports and two reserved producer IDs with the answer. It publishes the microphone and camera at once and does not wait for the server to confirm a transport's `connect`. An ID is good for one `produce` on that transport. A refused `connect` goes to the recovery steps of ADR 0025, like a transport that fails later. The phone apps ask in the same way.

**The call shows when the server lets the person in.** Media is set up behind it. Until the page can send, the microphone button says it is starting and shows a spinner. Whether the microphone starts muted is read right before it is published, so a press on mute in between wins. Recovery is blocked while the join itself publishes, or both would publish the same microphone. If setup fails, the usual reconnect runs. A reconnect still sets up media first, because the call is already on screen.

**The page gets ready before the click.** Pointing at, touching or focusing New meeting or Join, or a settled name, asks for the token and opens the socket. The click uses both. When the page already knows who the person is, it does this as soon as it opens: for a new meeting on the home page, for the meeting of a link (signed-in people only), and for a typed code once typing stops. An early connection that ran out is replaced when the person next moves the pointer, types or comes back to the tab, so an idle tab holds none. The rules:

- The request says it only prepares, and holds no place. The socket joins nothing until the click, so nobody sees it, and lock, knock, limits and codes are checked when `joinRoom` arrives, as always.
- It belongs to one name, account, room and role, lasts 60 s, and is dropped when any of them changes. No camera or microphone is opened for it.
- The socket names itself early. An SFU takes 1000 of these, 200 from one network and 4 from one person, at a limited rate, and closes one that has not joined after 75 s. A page opens six in a row and then one every 10 s. Over a limit, the page keeps the token and opens a socket at the click.
- An early connection never has the last word. If its server is gone, does not answer in 4 s, or refuses, the page asks again the normal way, once. Only a request for a code is not repeated, since the person has to answer it.

**A second, direct address.** An SFU can have an address that does not pass through Cloudflare (`SFU_DIRECT_URL`). The join answer offers it next to the usual one if the web app lists it (`SFU_DIRECT_URLS`). The page tries it first, starts the usual one after 250 ms or as soon as the direct one fails, and keeps the first that completes its handshake. The tab remembers which one won. After the usual one won, it does not try the direct one again. `sfuUrl` keeps its meaning.

**The phone apps do all of this too.** The rules live in shared Swift, with one small socket class for each platform. Four things differ:

- A phone has no pointer, so it gets ready when the home page or the join page is on screen and the name is known, also for a guest whose name the phone kept, and again when a finger touches the screen. It drops everything when the app leaves the screen or the network goes away.
- The code of a new meeting is made on the home page and checked for being free when the join page opens. Both used to happen after the press.
- The call page is drawn once before media is set up. Both need the main thread, and starting the phone's audio alone can hold it for 50 to 180 ms.
- A phone tries the direct address again as soon as its network changes, because a phone moves between networks all day.

Android's media library wants the ID of a new producer as the return value of a callback. With a reserved ID the app has it already and does not hold a thread for the server's answer ([ADR 0045](0045-android-sends-audio-first.md)).

## Consequences

- The numbers depend on the trip time to the SFU, not on how many things a join sets up.
- Another request between the click and `joinRoom` costs every join a trip. Add to an answer that is already on its way.
- The person can be in the call for a moment without sending. Anything that assumes "joined" means "sending" has to check the send path.
- An early token names what was true up to 60 s before the click. The room is still checked on `joinRoom`.
- A page that gets ready costs a join request, TURN credentials and a socket that may never be used. Every visit to the home page by a known person now costs this. Waiting for the pointer did not work: a press follows it by about 0.3 s, and getting ready through Cloudflare takes 1.5 to 2.5 s.
- After a redirect to another SFU the page uses the usual route, because the redirect names only that address.
- On the web, a tab that moved from a network that blocks the direct address to one that does not stays on the usual route until it closes.

## Alternatives considered

- **Join before the click and hide it:** the host would see a knock, and a room could open for somebody who never came.
- **Hold a place while getting ready:** a hover would pin a room to an SFU for 20 s and let a page place rooms for free.
- **Wait for the server to confirm `connect` before producing:** one more trip, to learn something that recovery already handles.
- **Show the call and turn the microphone button off until it is ready:** nobody could mute in the moment they most want to.
- **Try both addresses at the same time:** every join would open two connections, also where the direct one is quick.
- **Only the direct address:** some networks block it, and Cloudflare protects the usual one.

## Code

- `packages/meeting-core/src/room-entry.ts`, `packages/sfu/server/http/createApp.ts`: `/routing/entries`
- `apps/web/src/lib/sfu-routing-policy.ts`: `findRoomSfu`
- `packages/sfu/server/socket/earlySockets.ts`: `limitEarlySockets`
- `packages/sfu/config/directUrl.ts`: `readDirectUrl`
- `apps/web/src/app/lib/early-connection.ts`: `createEarlyConnections`
- `apps/web/src/app/hooks/useJoinIntent.ts`
- `apps/web/src/app/lib/sfu-socket.ts`: `openSfuSocket`
- `apps/web/src/app/hooks/useMeetSocket.ts`: `connectSocket`, `joinRoomInternal`, `startJoin`
- `packages/sfu/test/join-transports.test.ts`, `packages/sfu/test/early-sockets.test.ts`
- `apps/web/test/early-connection.test.ts`, `apps/web/test/early-join.test.tsx`, `apps/web/test/join-intent.test.tsx`, `apps/web/test/sfu-socket.test.ts`, `apps/web/test/in-call-device-intent.test.tsx`, `apps/web/test/mic-starting-button.test.tsx`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/EarlyConnections.swift`: `EarlyConnections`
- `apps/conclave-skip/Sources/Conclave/Core/Networking/SfuOpening.swift`: `SfuOpening`, `SfuRouteMemory`
- `apps/conclave-skip/Sources/Conclave/Core/WebRTC/TransportSignals.swift`
- `apps/conclave-skip/Sources/Conclave/Core/Call/ScreenFrame.swift`
- `apps/conclave-skip/Sources/Conclave/Features/Home/PremeetingPresenter.swift`: `refreshReadiness`, `screenTouched`
- `apps/conclave-skip/Sources/Conclave/Features/Meeting/MeetingViewModel.swift`: `joinRoom`, `setUpJoinMedia`
- `apps/conclave-skip/Tests/ConclaveTests/CallShownBeforeMediaTests.swift`, `EarlyConnectionsTests.swift`, `TransportSignalsTests.swift`
- Operations: [`docs/ops/direct-sfu-route.md`](../ops/direct-sfu-route.md)
