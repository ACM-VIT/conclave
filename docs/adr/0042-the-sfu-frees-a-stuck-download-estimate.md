# 0042. The SFU frees a download estimate that got stuck

- Status: Accepted
- Date: 2026-12-29

## Context

For each listener, mediasoup estimates how much the download link can carry and forwards only the camera layers that fit. After a link was starved for half a minute and opened again, the picture often never came back.

The cause is in mediasoup's estimator, rewritten in 3.32.0 and unchanged in 3.40.0. We saw it with a worker that logged its state:

1. While packets are lost, `LossBasedController` limits the estimate to 1.5 times what the listener receives.
2. It leaves that state only when this limit reaches the delay-based estimate or the configured maximum.
3. With only audio arriving, about 54 kbps, the limit is about 71 kbps. The smallest camera layer does not fit, so nothing more is sent, so the limit does not move.
4. The delay-based estimate always stays a little higher. mediasoup's probes succeed and raise it further, but the lower limit still wins.

The estimate then stands perfectly still on an open link. The same happens one step up: cameras come back at the smallest layer and never get sharper.

mediasoup reports this as [issue 2045](https://github.com/versatica/mediasoup/issues/2045). A fix, [pull request 2067](https://github.com/versatica/mediasoup/pull/2067), was closed without a merge.

## Decision

The SFU watches each receive transport twice a second. It acts only when a camera that is being sent does not arrive in the layer the listener wants, and the estimate has not moved by more than 1 %:

- **No camera arrives:** still for 1 second.
- **A camera arrives smaller or less smooth than wanted:** still for 5 seconds. On a link that is really full the estimate keeps moving.

A camera that is paused, hidden or not sent does not count as missing. A layer counts as wanted only when the server measures traffic on it, because senders declare layers they do not always send. A camera declared with three frame rates and sent with two is complete with two. That measurement costs the media worker a question, and in a webinar hundreds of people watch one camera, so all viewers of a camera share one answer a second. A size the sender has switched off needs no question at all. A listener who gets every camera, or who has no camera to get, is never touched.

Asking for room uses `setMaxOutgoingBitrate`. The SFU first sets the maximum to the current estimate for 500 ms. That meets the second exit in step 2, so the estimator returns to its normal state without raising what is sent. Then the SFU allows twice the estimate, and mediasoup sends one short probe at that rate. If the estimate grows, the SFU doubles again at once. If it does not, the SFU waits 2.5 seconds, then 5, then 8, and stays at 8. Ten quiet seconds reset the wait.

The ceiling on a weak link is therefore one probe at twice what the link already carries, at most every 8 seconds.

The maximum is removed only from 1 Mbps up, or once every camera arrives complete. Without a maximum mediasoup probes at up to 10 Mbps, and that burst would hold up audio on a thin link for more than half a second. It also stays when the last camera is switched off or hidden, because nothing then shows that the link has room. The next camera starts small and takes the maximum away within seconds.

This module is the only place that sets this maximum. It ends with its transport, and a reconnect or a server drain makes a new transport without one.

## Measurements

One real mediasoup worker per run, a starved link that opens again, and lost audio packets over 90 weak seconds. "Never" means not within the 30 seconds we watched.

| | mediasoup 3.34.1 alone | This decision | Worker with pull request 2067 | mediasoup 3.31.0 |
| --- | --- | --- | --- | --- |
| 2 people, 56 kbps: picture back | never in 5 of 6 | 8 s, 5 of 5 | 6 to 8 s, 5 of 5 | 2 to 5 s, 5 of 5 |
| 4 people, 165 kbps: all sharp | never in 5 of 8 | 4 to 12 s, 5 of 5 | 4 to 7 s, 5 of 5 | 2 to 15 s, 5 of 5 |
| 2 people, 80 kbps: lost audio | 0, 0, 0 | 0, 0, 0 | 0, 0, 0 | 37, 9, 39 |
| 4 people, 200 kbps: lost audio | 0, 0, 0, 0 | 0, 5, 0, 1 | 0, 0, 0, 0 | 613, 200, 316, 234 |
| 4 people, 300 kbps: lost audio | 0, 1338, 0, 0 | 795, 0, 91, 656 | 0, 0, 802, 98 | 191, 0, 0, 0 |

At 300 kbps there is no clear harm or gain. The other runs there:

- mediasoup 3.34.1 alone: 59, 987, 0, 853, 423
- this decision: 0, 33, 0, 204, 92
- this decision with the final waits of 1 and 2.5 seconds: 131, 22, 1424, 518, 0

With the final waits the picture came back in 8 to 9 seconds in 8 of 8 runs, an 80 kbps link lost no audio in 4 of 4 runs, and a 200 kbps link lost 0, 0, 0, 6 and 0 packets.

The committed test on a real worker got the full size camera back within 13 seconds in 6 of 6 runs. Without this decision it did not come back in 40 seconds in 6 of 6. The test waits for the full size, because a stuck estimate can drift just high enough for the smallest picture at half its frame rate.

## Consequences

- The picture cannot return much sooner than 6 seconds, because the estimator first has to forget the losses of the last 4 seconds. An ask before that fails, so the worst case is about 14 seconds.
- A link that is really too thin for a camera carries 2 to 5 kbps of probes.
- Delete this module when a mediasoup release leaves the loss-limited state by itself. `packages/sfu/test/downlink-estimate-real-worker.test.ts` must then pass without it.

## Alternatives considered

- **Pin mediasoup 3.31.0:** the old estimator is faster, but it overfills thin links and audio pays for it.
- **Patch the worker with pull request 2067:** 1 to 2 seconds faster, but we would build and maintain our own worker for every platform.
- **Set a minimum estimate:** it sends more than a thin link carries, all the time.
- **Remove the maximum at once when a camera is missing:** the burst described above.

## Code

- `packages/sfu/server/downlinkEstimateRecovery.ts`: `recoverStuckDownlinkEstimate`, `readCameraDelivery`, `isMoreSentThanArrives`
- `packages/sfu/config/classes/Room.ts`: `createWebRtcTransport`
- `packages/sfu/test/downlink-estimate-recovery.test.ts`
- `packages/sfu/test/downlink-estimate-real-worker.test.ts`
- `packages/sfu/test/support/listenerOnALink.ts`: `startListenerOnALink`
