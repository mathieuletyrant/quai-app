# The `quai.stream` zone on Cloudflare

What is set on the zone itself, by hand or through the API: nothing here is in a `wrangler.jsonc`, so
nothing deploys it. Change a setting, change its line here. The Workers and their containers are in
[`cloudflare-cloud`](cloudflare-cloud) and [`cloudflare-demo`](cloudflare-demo). A third Worker,
[`cloudflare-community`](cloudflare-community), has no address: every 30 minutes it reads the hosted Cloud's `/status`
and tells our Discord (one message kept up to date, a post for each new home and each outage).

Free plan. The domain is registered at Cloudflare.

## Addresses

| Name | What answers |
| --- | --- |
| `quai.stream` | The site (`apps/site`). `www` redirects to it (301). |
| `cloud.quai.stream` | The hosted Quai Cloud (`cloudflare-cloud`). |
| `demo.quai.stream` | The demo home (`cloudflare-demo`). |
| `review.quai.stream` | The review home (`cloudflare-demo`). |

All four are proxied: no address behind Cloudflare is public.

## Settings

| Setting | Value | Why |
| --- | --- | --- |
| Always Use HTTPS | on | A request sent over `http://` would carry the device token in clear. |
| Minimum TLS version | 1.2 | The app and Quai Home speak 1.2 or 1.3. |
| TLS 1.3, HTTP/3 | on | |
| DNSSEC | on | Cloudflare, as the registrar, publishes the DS record itself. |
| HSTS | off | Not turned on yet: hard to take back once browsers have kept it. |
| Bot Fight Mode | off, on purpose | It applies to the whole zone and challenges what isn't a browser: the app and Quai Home's WebSocket. |
| AI bots protections | off, on purpose | The site publishes `llms.txt` for them. |

## Mail

The zone receives mail through Cloudflare Email Routing (its `MX`, SPF and DKIM records).

| Record | Value |
| --- | --- |
| `_dmarc` TXT | `v=DMARC1; p=quarantine; adkim=r; aspf=r` |

`quarantine` rather than `reject`, in case mail is one day sent from an address of the domain
through another provider.

## Firewall rules

Custom rules, on `cloud.quai.stream` only:

1. **Scans blocked**: a path that ends in `.php`, holds `/.` (but `/.well-known/`), `/wp-`, `/cgi-bin`
   or `phpmyadmin`.
2. **Only what Quai Cloud serves**: any path but `/api/*`, `/home` (Quai Home's WebSocket) and
   `/status` is blocked (403). A new path served by Quai Cloud must be added to this rule.

Rate limiting (the free plan's one rule):

- **Pairing**: `POST /api/devices` on `cloud.quai.stream`, 5 requests per 10 seconds per IP address,
  then blocked for 10 seconds (429). A pairing is one request. Only Quai Cloud sees the codes no
  home announced, and it counts nothing itself: this is what slows guessing them.

The Cloudflare Free Managed Ruleset and the DDoS rules run on the whole zone.

## Checking from outside

```sh
curl -s -o /dev/null -w "%{http_code}\n" http://cloud.quai.stream/api/health   # 301
curl -s -o /dev/null -w "%{http_code}\n" https://cloud.quai.stream/api/health  # 200
curl -s -o /dev/null -w "%{http_code}\n" https://cloud.quai.stream/home        # 426: reached, wants a WebSocket
curl -s -o /dev/null -w "%{http_code}\n" https://cloud.quai.stream/            # 403
```
