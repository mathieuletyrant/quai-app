# Quai Cloud behind a reverse proxy

At home the app talks to Quai Cloud on the address Quai Home links to (its `QUAI_CLOUD_URL`,
`http://umbrel.local:8787`, say). Away from home it needs a public address: put Quai Cloud behind
a reverse proxy, and tell Quai about it with two variables.

| Env | |
|---|---|
| `QUAI_CLOUD_PUBLIC_URL` | The public address, e.g. `https://quai.example.com`. Added to the pairing QR code after the local one. |
| `QUAI_CLOUD_PUBLIC_HEADERS` | The headers the proxy requires from the app, if any. |

Nothing in Quai is tied to one proxy: any proxy that lets a client in with fixed request headers
works (Cloudflare Access service tokens, Pangolin, Authentik or Authelia header tokens, an nginx
`map` on a secret header…).

## What to expose

It depends on what the proxy checks.

- **The proxy guards every path** (Cloudflare Access, Authentik, Pangolin…): expose the whole of
  Quai Cloud. The app gets in with its access headers. `/home` being reachable is harmless: nothing
  gets past the proxy without a login or the headers, and Quai Home connects on the home network
  anyway. The console isn't there: it is Quai Home's, and Quai Cloud refuses `/console-api` on its
  port.
- **The proxy checks nothing** (a plain tunnel or port forward): expose **only `/api/*`**. It is
  what the app calls, and every route of it but `/api/health` and the pairing needs the device
  token. Keep `/home` on the home network. `/console-api/*` answers nothing on Quai Cloud's port:
  the console is served by Quai Home, behind its own password, and relayed over the link.

## `QUAI_HOME_ID`

Quai Cloud serves every Quai Home that links to `/home` and proves its key, each on its own: a home
never sees another's iPhones, flows or journal. But any Quai Home that reaches `/home` can use your
Cloud and its push key. If `/home` can be reached from outside the home network, set `QUAI_HOME_ID`
to your home's id, the 32 hex characters Quai Home logs once linked (`linked as home 3f9a…`), or
to several, comma-separated: any other home is then refused at the handshake, with a reason that
names the ids. `QUAI_MAX_HOMES` caps how many homes are linked at once.

A token issued before homes had ids (the secret alone) is relayed only when `QUAI_HOME_ID` names
exactly one home; otherwise the Cloud answers offline rather than risk sending it to another home.
A pairing code goes only to the home that announced its hash: an unknown or spent code is never
relayed to another home. A request with neither a token nor a pairing code reaches no home, not
even the only one linked: the Cloud answers it offline itself (but its own `/api/health`).

What a home answers is passed on as data: the Cloud adds `X-Content-Type-Options: nosniff` and a
`Content-Security-Policy` that runs nothing, so no Quai Home can have a page of its own shown at
your Cloud's address.

## `QUAI_CLOUD_PUBLIC_HEADERS`

`Name: value` pairs, separated by `;` or line breaks, so the whole list fits in one settings field:

```sh
QUAI_CLOUD_PUBLIC_HEADERS="CF-Access-Client-Id: 1a2b3c.access; CF-Access-Client-Secret: 4d5e6f…"
```

- A value can't hold a `;` or a line break; spaces around names and values are trimmed.
- Names are HTTP tokens (letters, digits, `-` and a few symbols). Each name once.
- Refused, because Quai or HTTP itself sets them: `Authorization` (the device token is
  `Authorization: Bearer`), `Proxy-Authorization`, `Host`, `Content-Type`, `Content-Length`,
  `Cookie`, and the hop-by-hop headers (`Connection`, `Keep-Alive`, `Transfer-Encoding`,
  `Upgrade`, `TE`, `Trailer`, `Expect`…).

A malformed value stops Quai Cloud at startup with a message naming the entry. Values are never
logged nor shown: the console's Settings page and pairing panel list the header names only.

### What the app does with them

- They travel in the pairing QR code (`quai://pair?…&header=Name%3A%20value`), with the addresses.
  Apps that predate them ignore that part.
- The app keeps them in the Keychain with its device token, and sends them on every request to
  Quai Cloud: the screens, the token reports, and the Live Activity buttons (Play/Pause, Stop),
  which run in the background.
- It sends them to every address it tries, the local one included. That is simpler than tying
  them to one address and harmless: Quai ignores them, and every address is already trusted with
  the device token, a bigger secret.
- When a request is refused by the proxy (a 401 or 403 that isn't Quai's JSON, or a login page),
  the app says "Blocked by your proxy: check the access headers" rather than a generic error.
- Settings → Connection lists the addresses and the header names, and lets the user add or remove
  headers by hand, for a proxy set up after pairing. Showing a new QR code in the console and
  pairing again brings them too.

## Example: Cloudflare Access with a service token

1. In Cloudflare Zero Trust, **Access → Service credentials → Service tokens**: create a token for
   Quai. Copy its Client ID and Client Secret (the secret is shown once).
2. **Access → Applications**: add a self-hosted application for `quai.example.com` (every path)
   with two policies: an **Allow** policy for you (your email, signed in with Google or any login
   method), and a **Service Auth** policy whose rule includes that service token, for the app.
3. In the tunnel (**Networks → Tunnels → Public hostnames**), route `quai.example.com` to Quai
   Cloud (`http://<host>:8787`, the container's port, not one that goes through the host's own
   login).
4. Set on Quai Cloud and restart it:

   ```sh
   QUAI_CLOUD_PUBLIC_URL=https://quai.example.com
   QUAI_CLOUD_PUBLIC_HEADERS="CF-Access-Client-Id: <client id>; CF-Access-Client-Secret: <client secret>"
   ```

5. In the console, **iPhones → Pair an iPhone**: the panel says which access headers the code
   carries. Scan it. An iPhone already paired either pairs again, or gets the two headers typed in
   Settings → Connection → Access headers.

Check from outside: `curl https://quai.example.com/api/health` is refused, and the same with
`-H "CF-Access-Client-Id: …" -H "CF-Access-Client-Secret: …"` answers `{"status":"ok",…}`.

## A service behind a proxy

Quai Home usually calls the services next to it, by a name or an address of the home. When it
reaches one through a reverse proxy that wants headers (Quai Home on another machine, a service
published behind Cloudflare Access), give it that service's access headers: in the console's Services
page (a service's **Access headers**, which shows their names once saved, never their values), or on
Quai Home, where a variable wins over the page:

```sh
QUAI_RADARR_URL=https://radarr.example.com
QUAI_RADARR_HEADERS="CF-Access-Client-Id: <client id>; CF-Access-Client-Secret: <client secret>"
```

- One variable per service: `QUAI_SONARR_HEADERS`, `QUAI_QBITTORRENT_HEADERS`, `QUAI_JELLYFIN_HEADERS`…
- Written as `QUAI_CLOUD_PUBLIC_HEADERS` above, with the same names refused. A header the service's
  own key uses (`X-Api-Key`) keeps the key.
- Quai Home sends them with every call to that service, a download client's login included. They never
  leave Quai Home, and a report's logs have their values taken out.
- Malformed, Quai Home doesn't start and says which variable.
