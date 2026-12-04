# @conclave/sfu

Conclave's mediasoup SFU: socket.io signaling, the HTTP admin API (`server/http/createApp.ts`), scheduling and webinars, the game runtime (`server/games/README.md`) and the authority app host (`server/apps/authority`). Settings are in `config/config.ts`; deploy runbooks are in the repository's `docs/ops`.

```sh
pnpm -C packages/sfu run dev        # local SFU on :3031
pnpm -C packages/sfu run typecheck
pnpm -C packages/sfu run test
```

## Identity

- Key every access decision (allow and block lists, lobby entries) by `userKey`; the session-scoped `userId` changes per tab.
- Every participant can see a guest's `userKey`; never treat one as proof of identity.
- Trust `guestWas` only from HttpOnly guest pass cookies; a copied join token proves nothing about other passes. A service that mints guest tokens elsewhere must sign a `guestProof` only that guest can obtain.

## Media

- Call `reportWebcamCodecFailure` only for a proven local VP9 encoder fault, never for network, ICE or timeout errors.

## Production host

- `sfu-a` and `sfu-b` on one host are blue/green redundancy, not regions; lower latency for a region needs an SFU host in that region.
- Pull the target revision before running `scripts/deploy-sfu.sh`, so the updated script runs.
- Leave `SFU_WORKER_COUNT` unset on the production VM; the SFU derives it. Set `SFU_WORKER_HOST_INSTANCES=3` when staging shares the VM.
- Before deploying, reserve the RTC range for production and staging (40000-42200) in `net.ipv4.ip_local_reserved_ports`.
- Firewall: open public UDP and TCP for the first B ports of each instance's RTC range, where B is the effective budget from `resolveWebRtcPortBudget` in `config/workerSettings.mjs`, and relay-source UDP for the rest (ranges in the root `docker-compose.sfu.yml` and `docker-compose.sfu-staging.yml`). Change the firewall before the budget or the ranges, and keep old ranges open until their calls drain.
