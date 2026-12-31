# 0087. An ICE address travels under two names

- Status: Accepted
- Date: 2026-12-31

## Context

mediasoup used to give each ICE candidate its address twice, as `ip` and as `address`. Version 3.40 dropped `ip`. The phone apps required `ip`, so after that update no phone could join a call, while the website worked.

## Decision

- The SFU adds `ip` to every candidate it sends, with the value of `address`.
- The phone apps accept either name and hand both to their media library.

## Consequences

- Phone apps already installed join again as soon as the SFU has this change.
- A later media library that drops either name does not stop the phones.

## Alternatives considered

- **Change only the phone apps:** the installed apps stay broken until each person updates, and the App Store app until its next release.
- **Go back to the earlier mediasoup:** loses the security and media fixes for one missing field.

## Code

- `packages/sfu/server/socket/handlers/transportHandlers.ts`: `describeTransport`
- `packages/sfu/test/join-transports.test.ts`
- `apps/conclave-skip/Sources/Conclave/Core/Models/SocketMessages.swift`: `IceCandidate`
- `apps/conclave-skip/Tests/ConclaveTests/IceCandidateTests.swift`
