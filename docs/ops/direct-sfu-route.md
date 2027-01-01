# A direct route to each SFU

Signaling normally goes through Cloudflare. An SFU can also have a second
address that leads straight to its host. The page then tries the direct address
first and starts the usual one 250 ms later, and keeps whichever is ready first
([ADR 0075](../adr/0075-a-join-starts-before-the-click-and-shows-before-media.md)).
Nothing changes until both settings below are set. The phone apps do the same,
and try the direct address again when their network changes.

| Where | Setting | Value |
| --- | --- | --- |
| SFU, one per instance | `SFU_DIRECT_URL`, from `SFU_A_DIRECT_URL`, `SFU_B_DIRECT_URL` or `SFU_STAGING_DIRECT_URL` in the host's `.env` | `https://sfu-a-direct.acmvit.in` |
| Web app, in `apps/web/wrangler.jsonc` | `SFU_DIRECT_URLS` | every direct address, separated by commas |

The SFU does not start with an address that is not an `https` origin. The web
app offers a direct address only when `SFU_DIRECT_URLS` lists it, and adds the
listed ones to the content security policy. Two instances never share a direct
address: a page that reaches the wrong one is sent back to the usual route.

## Before you start

- The direct names show the host's address to anyone who looks them up. WebRTC
  already tells every caller that address, so it is not a secret.
- Port 443 has to accept visitors who do not come through Cloudflare. Check the
  Azure network rules and the host's own firewall. If 443 only takes
  Cloudflare's ranges today, opening it also exposes every other site on this
  nginx, and some may rely on Cloudflare for protection. Ask their owners first,
  or give the direct names a second public IP and listen only there.
- Media does not change. It already goes straight to the host.

## 1. DNS

In Cloudflare, zone `acmvit.in`, add an A record for `sfu-a-direct` and one for
`sfu-b-direct`, both to the SFU host. Set them to **DNS only** (grey cloud) with
a TTL of 300 s. Add an AAAA record only if the host answers on IPv6.

```bash
dig +short sfu-a-direct.acmvit.in   # the host's own address, not a Cloudflare one
```

## 2. Certificates

Cloudflare's origin certificates are only trusted by Cloudflare, so these names
need a public one. Port 80 on the host is open, so certbot can answer the
challenge there through nginx:

```bash
certbot certonly --nginx \
  --cert-name conclave-direct \
  -d sfu-a-direct.acmvit.in -d sfu-b-direct.acmvit.in \
  --deploy-hook 'nginx -t && systemctl reload nginx'
certbot renew --cert-name conclave-direct --dry-run
```

`certonly` leaves the site files as they are. If the zone has CAA records, they
have to allow the issuer.

## 3. nginx

Save this as `/etc/nginx/sites-enabled/zy-conclave-direct.conf`. It is read
inside `http`. The name matters: nginx uses the first site it reads for visitors
who name no known site, and `conf.d` is read before `sites-enabled`.

```nginx
limit_conn_zone $binary_remote_addr zone=conclave_direct_visitor:10m;
limit_conn_zone $server_name zone=conclave_direct_total:1m;
limit_req_zone $binary_remote_addr zone=conclave_direct_opening:10m rate=20r/s;

map $http_upgrade $conclave_direct_is_websocket {
    default 0;
    "~*^websocket$" 1;
}

map $ssl_server_name $conclave_direct_sfu {
    sfu-a-direct.acmvit.in 127.0.0.1:3031;
    sfu-b-direct.acmvit.in 127.0.0.1:3032;
}

server {
    listen 443 ssl;
    server_name sfu-a-direct.acmvit.in sfu-b-direct.acmvit.in;

    ssl_certificate /etc/letsencrypt/live/conclave-direct/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/conclave-direct/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:conclave_direct:10m;
    ssl_session_timeout 1d;

    set_real_ip_from unix:;

    client_header_timeout 5s;
    client_max_body_size 1k;
    limit_conn conclave_direct_visitor 600;
    limit_conn conclave_direct_total 4000;
    limit_conn_status 429;
    limit_req zone=conclave_direct_opening burst=200 nodelay;
    limit_req_status 429;

    location = /socket.io/ {
        if ($conclave_direct_is_websocket = 0) {
            return 404;
        }
        proxy_pass http://$conclave_direct_sfu;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_connect_timeout 2s;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }

    location / {
        return 404;
    }
}
```

What each part is for:

- **Visitor's address.** This nginx takes the visitor's address from
  `CF-Connecting-IP` when the connection comes from Cloudflare's ranges. That is
  right for the usual names and wrong here: anyone can run a Worker, connect from
  one of those ranges and name any address they like. `set_real_ip_from unix:;`
  replaces the inherited list for these names, so `$remote_addr` stays the
  connection's own address. `X-Forwarded-For` is set to it, not appended to.
  The SFU counts wrong webinar codes and early connections by that address
  ([ADR 0067](../adr/0067-a-webinars-code-lives-where-the-webinar-lives.md)).
- **WebSocket only.** The page needs nothing else from this name. The admin and
  routing API, health and chat images stay behind the usual one.
- **Limits.** A campus or an office shares one address, so 600 open connections
  and 20 new ones a second (200 at once) are per address, not per person. The
  4000 is for each server block. The SFU has its own limits on top.
- **Timeouts.** The SFU pings every 25 s, so 120 s of silence is a dead
  connection.

Each open call holds two nginx connections, one on either side. Check that
`worker_connections` times the number of workers, and the file limit, leave room
for the other sites. The production host has two workers and uses
`worker_connections 8192` and `worker_rlimit_nofile 20000`. Then:

```bash
nginx -t && systemctl reload nginx
```

A reload keeps old workers until their calls end.

## 4. Check the names before anyone uses them

From a machine outside the host:

```bash
curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' https://sfu-a-direct.acmvit.in/health   # 404 0
curl -sS --http1.1 -m 3 -i -N \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  'https://sfu-a-direct.acmvit.in/socket.io/?EIO=4&transport=websocket' | head -1                      # HTTP/1.1 101
```

## 5. Turn it on

1. Set `SFU_A_DIRECT_URL` and `SFU_B_DIRECT_URL` in the SFU host's `.env` and
   deploy the SFUs as usual ([`sfu-deploys.md`](./sfu-deploys.md)).
2. Deploy the web app. `SFU_DIRECT_URLS` is in `apps/web/wrangler.jsonc`.

The SFUs go first. Until the web app lists the addresses, no page is told about
them.

## Turn it off

Remove `SFU_DIRECT_URLS` from `apps/web/wrangler.jsonc` and deploy the web app.
New joins use only the usual route from then on. If the direct names break while they are on, a page
loses 250 ms once and stays on the usual route until its tab closes. A phone
loses 250 ms again each time its network changes.
