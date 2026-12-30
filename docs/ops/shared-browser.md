# Shared browser

Per-room shared browser. Two backends: Cloudflare Browser Run (Kitesurf), which runs inside the SFU, and the standalone Chromium/noVNC service in `packages/shared-browser`.

## Kitesurf

Set on the SFU:

```bash
SFU_BROWSER_BACKEND=kitesurf
CLOUDFLARE_ACCOUNT_ID=<account-id>
CLOUDFLARE_BROWSER_RUN_TOKEN=<browser-run-edit-token>
```

The default `auto` picks Kitesurf when both Cloudflare values are set (`resolveBackendMode` in `packages/sfu/server/browserServiceClient.ts`). The SFU opens one session per shared browser and sends the page to everyone over the meeting socket, so Cloudflare sees one connection however many people watch, and nobody gets a link to the session ([ADR 0073](../adr/0073-the-shared-browser-is-drawn-by-conclave.md)). Browsers load the page renderer and fonts from the SFU under `/browser/`. A session nobody uses ends after `KITESURF_IDLE_TIMEOUT_MS` (30 minutes).

Kitesurf has no audio or video playback and weaker site compatibility; use `SFU_BROWSER_BACKEND=chromium` for media, WebGL, logged-in sessions and sites that block automation.

## Chromium on its own VM

On the browser VM, run `./scripts/deploy-browser-service.sh`. It builds the images and starts `browser-service` from `docker-compose.browser.yml`, which lists every setting and default. First install the log settings on that VM ([Server logs](sfu-deploys.md#server-logs-30-days)); the service logs to journald.

- VM: set `BROWSER_SERVICE_TOKEN` (`openssl rand -hex 32`) and `BROWSER_SERVICE_HOST` (the private address the SFU reaches).
- SFU: set `SFU_BROWSER_BACKEND=chromium`, `BROWSER_SERVICE_URL=http://<browser-vm-private-ip>:3040`, the same `BROWSER_SERVICE_TOKEN`, and `PLAIN_TRANSPORT_ANNOUNCED_IP` reachable from the VM.
- Firewall: the VM must reach the SFU RTP range (`RTC_MIN_PORT` to `RTC_MAX_PORT`). Expose the service API only to SFU hosts over a private network.
- noVNC: each session gets a random VNC password in the link's URL fragment. For internet access, serve noVNC through an HTTPS reverse proxy, set `BROWSER_PUBLIC_BASE_URL` to it, and set `NOVNC_BIND_ADDRESS=127.0.0.1` when the proxy is on the same host. Without a proxy, open the `NOVNC_PORT_START` to `NOVNC_PORT_END` range to clients and set `BROWSER_HOST_ADDRESS` to the VM's public address or hostname: with neither `BROWSER_PUBLIC_BASE_URL` nor `BROWSER_HOST_ADDRESS` set, the service hands out `http://localhost:<port>` links that point each participant at their own machine. Set the same `BROWSER_PUBLIC_BASE_URL` or `BROWSER_HOST_ADDRESS` in the web build so its `frame-src` allows the viewer ([web-workers.md](web-workers.md)).

To run the browser service next to the SFU on one host: `./scripts/deploy-sfu.sh --with-browser-local`.
