# 0047. The canary lets the kernel choose its media source address

- Status: Accepted
- Date: 2026-12-23

## Context

`deploy-sfu.sh` runs the canary on the SFU's host, where it sends media to `127.0.0.1`. From 0.28 on, werift binds each ICE socket to one enumerated interface address and never to loopback. The SFU, which listens on every address, answers such a socket from the interface address instead of `127.0.0.1`. werift drops an answer from an address it did not ask, so the call fails and the deploy rolls back.

## Decision

`canary-call.ts` sets `iceInterfaceAddresses.udp4` to `0.0.0.0`. The kernel then picks the source address that belongs to the route, for loopback and for any other `--candidate-ip`.

## Consequences

- werift still lists its candidates from non-loopback interfaces, so the canary cannot run on a machine that has only loopback.
- The canary cannot reach a host-network SFU from a Docker bridge network on the same host: the SFU answers from the bridge's gateway address.

## Alternatives considered

- **Bind the candidate IP:** works only when the canary's own machine owns that address, so it fails against an SFU on another machine.
- **Hold werift at 0.26.0:** its sockets were always unbound, but the option gives the same result on the current release.

## Code

- `packages/sfu/scripts/canary-call.ts`: `installPolyfill`
- `packages/sfu/test/canary-media-address.test.ts`
