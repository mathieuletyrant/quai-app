<div align="center">

<img src="docs/icon.png" width="88" alt="Quai" />

# Quai

**Your Radarr, Sonarr and Jellyfin, Plex or Silo, live on your iPhone's Lock Screen.**

[![Image](https://img.shields.io/badge/ghcr.io-mathieuletyrant%2Fquai-6FD3C2?logo=docker&logoColor=white)](https://github.com/mathieuletyrant/quai-app/pkgs/container/quai)
![Effect](https://img.shields.io/badge/Effect-4.1-14161c)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Swift](https://img.shields.io/badge/SwiftUI-iOS%2026-f05138?logo=swift&logoColor=white)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)
[![Discord](https://img.shields.io/badge/Discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/ytrjjGXTKZ)
[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%99%A5-EA4AAA?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/mathieuletyrant)

</div>

<p align="center"><img src="docs/screenshots.jpg" width="880" alt="A download live on the Lock Screen, the Home, a Seerr request to approve and Jellyfin playback on the TV" /></p>

You request a movie. Quai puts it on your Lock Screen and in the Dynamic Island, and keeps it up
to date while the app is closed: searching, downloading (percent, speed, time left), importing,
ready to watch.

> [!NOTE]
> The iPhone app is free on the [App Store](https://apps.apple.com/app/id6836390669), iPhone only, iOS 26 or later. The next version is on the
> [TestFlight beta](https://testflight.apple.com/join/RpYX68mQ) first.

## ✨ What it does

**Live Activities**
- ⬇️ **Download**: from the request to "ready to watch", with live progress from qBittorrent, Transmission, Deluge, rTorrent, SABnzbd or NZBGet.
- ▶️ **Playback**: what's playing on Jellyfin, Plex or Silo, time left, and Play/Pause from the Lock Screen.
- 🙋 **Requests**: a Seerr request waiting for your approval, with Approve and Decline buttons.
- 🗓️ **Upcoming**: what your stack will do on its own, by date: the releases Radarr and Sonarr will grab, the deletions Reclaimerr or Maintainerr plans, what Cleanuparr will remove, and the space that really comes back.
Each iPhone has its own flows: it chooses which ones run, and what each step shows, in a small flow editor in the app.
You choose which ones run, and what each step shows, in a small flow editor in the app.

**Alerts**
- 🚨 **Notifications** for what may last: a service that stops answering, the media disk running low, a problem Radarr, Sonarr or Prowlarr report, the VPN down (Gluetun, restarted from the alert). One when it starts, one when it's over; what counts is set once for the home in the app (which kinds, after how long, under how much space), and each iPhone chooses which notify it.
- 🧹 **Gone**: a notification once Reclaimerr deleted a title (with the space that came back, when it surely did), or Cleanuparr removed a stuck download or cleaned a torrent after seeding. Off until turned on, per iPhone.
- 📅 **Today's releases**: one notification a day with today's episodes and movies, at the time you choose. Off until turned on, per iPhone.
- 🔎 **Spotted**: a notification once Spotarr identified a link shared through Quai, with the titles it spotted, to the iPhone that shared it.

The app is for living with Quai and shaping it (the home's alerts, each iPhone's own flows and notifications), the console for setting it up: services and iPhones, plus the journal of what Quai did.

**The app**
- 🏠 **Home**: what to fix, requests waiting for you, what's coming, the alerts and how full the disk is (tap it for each disk's free space over time, and what freed or filled it). What plays and downloads follows you in a bar above the tabs, like Music's mini player.
  On the Storage tile, What Fills It uses the combined space of the media disks. Now and Trend follow the fullest disk.
  Storage and disk low alerts show the mount path when disks share a name.
- 🖥️ **Machine**: a Home tile for the machine Quai Home runs on: its processor, its memory, its temperature and its network, now and
  over the last 24 hours. Add it from the tile gallery; its long press chooses which of them it shows.
- 🎞️ **Library**: your movies and series with their posters, and what's still missing.
- 🛠️ **To fix**: blocked imports (remove or import anyway), titles with no release (search and pick
  one), movies and series nothing monitors, so never downloaded (monitor them, delete them, or let them go), what Reclaimerr or Maintainerr is about to delete and what Cleanuparr is about to take out of the queue
  (keep it, or let it go).
- 🔎 **Search**: type or say a title, pick it among Radarr's and Sonarr's results, add it straight
  to them with the profile, folder and tags of the title added last, or your own (a series asks which seasons), no
  Seerr needed. A Lock Screen control opens it already listening, a Lock Screen widget with the
  keyboard up. Another app opens a title straight in Quai, to add it: `quai://movie/<TMDB id>`,
  `quai://series/<TVDB id>` (in Reeel, Open In actions `quai://movie/{tmdbId}` and
  `quai://series/{tvdbId}`), or the search on a text, `quai://search?query=<text>`. With Seerr, each iPhone can request as one of its users instead, in Settings → Add
  or request.
- 📤 **Share a link to Quai**: from Instagram, TikTok, YouTube or Safari, Share → Quai sends the link to Spotarr and
  shows the titles it spots, each In library or with Add (or Request), which opens it in Quai. Needs Spotarr.
- ✨ **Seerr's lists**: Trending, Popular, Upcoming and the lists you made in Seerr, each a Home tile and all of
  them on the Search tab before you type, every title with where it stands. Needs Seerr.
- ✨ **For you**: ideas of what to add next, from what the home added last (TMDB's recommendations,
  through Seerr), filtered by kind, genre, rating or to the ideas from what the home watched, each
  requested in a tap or hidden for the whole home.

## 🧭 How it works

Quai has two parts.

- 🏠 **Quai Home** runs next to your services, on your server, and runs Quai: it follows your
  downloads and playbacks, works out the Live Activities and every screen of the app, and serves
  the console. It holds your services' API keys and your data (paired iPhones, flows, preferences).
  It sets up the Radarr and Sonarr webhooks and polls only what's needed. It connects out: no port
  to open.
- ☁️ **Quai Cloud** is how the app reaches your Quai Home from anywhere, and what sends its pushes
  through Apple, signed with the push key. It relays, computes nothing and stores nothing. Each iPhone signs its requests with a key made at
  pairing that never leaves it, so the Cloud can carry a request but not make one.

```
 your server                                   anywhere
┌───────────────────────────────┐         ┌─────────────────┐          ┌────────┐
│ Radarr · Sonarr · qBittorrent │         │                 │  Apple   │        │
│ Jellyfin · Seerr · Reclaimerr │         │   Quai Cloud    │ ───────▶ │ iPhone │
│ Cleanuparr                    │         │                 │          │        │
│              ▲                │ ──────▶ │ (stores nothing)│ ◀─────── │        │
│              │                │ ◀────── │                 │   app    │        │
│          Quai Home            │         └─────────────────┘          └────────┘
│      (your keys, your data)   │
└───────────────────────────────┘
```

A Play/Pause tap on the Lock Screen goes iPhone → Cloud → Home, and Home calls Jellyfin, Plex or Silo.

Use our hosted Quai Cloud and you only run Quai Home; or run your own Cloud too.

## 🚀 Install

The app always pairs with a **Quai Home**: install it first, it is what the app's pairing code comes
from (not Jellyfin's Quick Connect).

🐳 **Docker**, with our hosted Quai Cloud: one container.

```yaml
services:
  quai-home:
    image: ghcr.io/mathieuletyrant/quai-home:latest
    restart: unless-stopped
    ports: ["8788:8788"]
    environment:
      QUAI_CLOUD_URL: wss://cloud.quai.stream/home
      QUAI_HOME_PASSWORD: change-me
      QUAI_INTERNAL_URL: http://<server>:8788
    volumes:
      - ./quai-home:/data
      # Optional, for Free up space: the downloads, read-only, where the download client sees them.
      - /path/to/downloads:/downloads:ro
      # Optional, for the Machine tile's network: the machine's network counters, read-only.
      # - /proc/1/net:/machine/net:ro

  # Optional, for Restart: the only way to Docker Quai Home is given. It lets through the list of
  # containers and a restart, from Quai Home alone. With it, set QUAI_DOCKER_URL: http://docker:2375
  # on quai-home.
  # docker:
  #   image: ghcr.io/wollomatic/socket-proxy:1.14.0
  #   restart: unless-stopped
  #   user: "0:0"
  #   read_only: true
  #   command:
  #     - -listenip=0.0.0.0
  #     - -allowfrom=quai-home
  #     - -allowGET=/containers/json
  #     - -allowPOST=/containers/[a-zA-Z0-9_.-]+/restart
  #   volumes:
  #     - /var/run/docker.sock:/var/run/docker.sock:ro
```

Then open the console at `http://<server>:8788`, sign in with `QUAI_HOME_PASSWORD`, set the
services' addresses and keys in **Services** (they stay in Quai Home's `/data`, never sent to Quai
Cloud), then choose **iPhones → Pair an iPhone** and scan the code with the iPhone.

☂️ **Umbrel**: install **Quai** from [Mathieu's Umbrel App Store](https://github.com/mathieuletyrant/umbrel-community-app-store),
set `QUAI_CLOUD_URL` to `wss://cloud.quai.stream/home` in its settings, open it, set the services' keys
in its **Services** page, and scan the QR code with the iPhone.

<details>
<summary>Your own Quai Cloud too</summary>

```yaml
services:
  cloud:
    image: ghcr.io/mathieuletyrant/quai:latest
    ports: ["8787:8787"]
    environment:
      QUAI_APNS_KEY_FILE: /keys/AuthKey.p8
      QUAI_APNS_KEY_ID: ABCDE12345
      QUAI_APNS_TEAM_ID: FGHIJ67890
    volumes: ["./keys:/keys:ro"]
  home:
    image: ghcr.io/mathieuletyrant/quai-home:latest
    ports: ["8788:8788"]
    environment:
      QUAI_CLOUD_URL: ws://cloud:8787/home
      QUAI_CLOUD_APP_URL: http://<server>:8787
      QUAI_HOME_PASSWORD: change-me
      QUAI_INTERNAL_URL: http://home:8788
    volumes: ["./data:/data"]
```

Live Activities need an Apple push key, and Apple only accepts pushes signed with the key of the
app's own developer account: a Cloud of your own means building the app with your own account.

</details>

<details>
<summary>All settings</summary>

**Quai Home**

| Env | |
|---|---|
| `QUAI_CLOUD_URL` | The Cloud's WebSocket, e.g. `ws://cloud:8787/home`. Without it Quai Home runs alone, and its console says what to set |
| `QUAI_CLOUD_APP_URL` | Where the iPhone reaches Quai Cloud at home, for the pairing QR code, when `QUAI_CLOUD_URL` is an address only Home reaches (`http://server:8787`). Default: `QUAI_CLOUD_URL` in http(s) |
| `QUAI_HOME_PASSWORD` | The console's password. Without it the console stays locked |
| `QUAI_HOME_PORT` | The console, the webhooks and `/health` (default `8788`) |
| `QUAI_CONSOLE_PUBLIC_URL` | The console's address from outside, behind your own proxy or tunnel. Added to the pairing QR code: the app's "Open the console" opens it when the console's address at home doesn't answer |
| `QUAI_INTERNAL_URL` | How Radarr and Sonarr reach Home, for the webhooks it sets up. Not set, or not reachable by them: a No webhook alert, and their history read every minute instead |
| `QUAI_DATA_DIR` | Where Home keeps its data (default `./data`, `/data` in the image) |
| `QUAI_DOWNLOADS_DIR` | Where the downloads are mounted, read-only, at the path the download client (qBittorrent, Transmission, Deluge) has them (default `/downloads`): the only folder Quai Home looks at, for Free up space, for the cross-seeds on a title's page, and for the space Upcoming and Delete say comes back |
| `QUAI_MACHINE_NET_DIR` | Where the machine's `/proc/1/net` is mounted, read-only, for the network on the Machine tile (default `/machine/net`); without it, the tile has no network |
| `QUAI_DOCKER_URL` | Optional, for Restart on the app's Services screen: the address of a socket proxy in front of Docker (`http://docker:2375`) that lets through `GET /containers/json` and `POST /containers/<name>/restart`, from Quai Home alone; never Docker's socket itself. A service's container is the one its address names. Without it, the app offers no Restart |
| `QUAI_TZ` | Time zone for "today", until an iPhone reports its own (default `UTC`) |
| `QUAI_RADARR_URL`, `QUAI_RADARR_API_KEY` | Radarr (Settings → General). Each service can be set in the console's Services page instead; a variable set here wins |
| `QUAI_SONARR_URL`, `QUAI_SONARR_API_KEY` | Sonarr (Settings → General) |
| `QUAI_<SERVICE>_WEB_URL`, `QUAI_<SERVICE>_PUBLIC_URL` | Optional, for each service (`QUAI_RADARR_WEB_URL`, `QUAI_JELLYFIN_PUBLIC_URL`…): its web addresses, where an iPhone opens its site, at home and from outside. The app's Services screen (tap the Services tile) opens a service's site in one tap, and the Library links each movie or series to its page in Radarr or Sonarr: at the address at home when it answers, else the one from outside. Also set in the console's Services page (Sites); a variable set here wins |
| `QUAI_<SERVICE>_HEADERS` | Optional, for a service Quai Home reaches through a reverse proxy that wants headers (`QUAI_RADARR_HEADERS`, `QUAI_QBITTORRENT_HEADERS`…): its access headers, `Name: value` pairs separated by `;`, e.g. a Cloudflare Access service token (`CF-Access-Client-Id: …; CF-Access-Client-Secret: …`). Quai Home sends them with every call to that service, beside its key. Also set in the console's Services page (Access headers); a variable set here wins. Malformed, Quai Home doesn't start and says which variable ([docs](docs/proxy.md#a-service-behind-a-proxy)) |
| `QUAI_JELLYFIN_URL`, `QUAI_JELLYFIN_API_KEY` | Jellyfin (Dashboard → API Keys) |
| `QUAI_PLEX_URL`, `QUAI_PLEX_API_KEY` | Plex, instead of Jellyfin or beside it: its key is the server owner's token (`X-Plex-Token`) |
| `QUAI_SILO_URL`, `QUAI_SILO_API_KEY` | Silo, instead of Jellyfin or beside it: its web address (port 8090, not its Jellyfin-compatible 8096), and an administrator's API key (Admin → Sign-in & Security → API Keys) |
| `QUAI_QBITTORRENT_URL`, `QUAI_QBITTORRENT_USERNAME`, `QUAI_QBITTORRENT_PASSWORD` | qBittorrent Web UI |
| `QUAI_TRANSMISSION_URL`, `QUAI_TRANSMISSION_USERNAME`, `QUAI_TRANSMISSION_PASSWORD` | Transmission, for a home that downloads with it, instead of qBittorrent or beside it (Quai reads every download client set): its address (`http://transmission:9091`; Quai Home calls its `/transmission/rpc`, or the path the address names when its `rpc-url` is another), and its remote access login when it asks for one |
| `QUAI_DELUGE_URL`, `QUAI_DELUGE_PASSWORD` | Deluge (2.x), for a home that downloads with it: the address of its Web UI (`http://deluge:8112`; Quai Home calls its `/json`) and the Web UI's password. Quai Home has the Web UI connect to its daemon when it isn't |
| `QUAI_RTORRENT_URL`, `QUAI_RTORRENT_USERNAME`, `QUAI_RTORRENT_PASSWORD` | rTorrent, for a home that downloads with it: the address of the web server in front of its XML-RPC (`http://rtorrent:8080`; Quai Home calls its `/RPC2`, as ruTorrent and Flood setups serve it, or the path the address names when it is served elsewhere, as a seedbox's `https://box.example/xmlrpc`), and that server's login when it asks for one. No Free up space nor Not connectable alert with it |
| `QUAI_SABNZBD_URL`, `QUAI_SABNZBD_API_KEY` | SABnzbd, for a home that downloads from Usenet: its address (`http://sabnzbd:8080`) and its API key (Config → General → Security; the full one, not the NZB key). Its service tile counts the jobs in its queue and opens them in Transfers. Quai can pause, resume or remove a job in the download queue. Transfers also shows jobs being processed, without actions. It seeds nothing, so seed cleanups, Free up space and Not connectable aren't its. Also set from the console's Services page. |
| `QUAI_NZBGET_URL`, `QUAI_NZBGET_USERNAME`, `QUAI_NZBGET_PASSWORD` | NZBGet, for a home that downloads from Usenet with it: its address (`http://nzbget:6789`) and its control login (Settings → Security: `ControlUsername`, `ControlPassword`), when it asks for one. As with SABnzbd, Transfers shows the processing stage. NZBGet also reports progress within a stage when known, and what it took counts in the Transfers tile's 24 hours. Also set from the console's Services page. |
| `QUAI_QBITTORRENT_2_URL`, `QUAI_QBITTORRENT_2_USERNAME`, `QUAI_QBITTORRENT_2_PASSWORD`, `QUAI_QBITTORRENT_2_NAME`, `QUAI_QBITTORRENT_2_FILES_ON_ANOTHER_SERVER` | A second qBittorrent, and so on up to `_9`. The same for the five other download clients, with the variables each one takes (`QUAI_SABNZBD_2_API_KEY`…, and `_HEADERS`, `_WEB_URL`, `_PUBLIC_URL`). `_NAME` is optional ("qBittorrent 2" without it), and the first one takes it too (`QUAI_QBITTORRENT_NAME`); no two can have the same name or address. `_FILES_ON_ANOTHER_SERVER` (`true` or `false`, the default), for a seedbox: its downloads are followed, but its files count neither in Free up space nor in the space that comes back. Also set in the console's Services page (Add another qBittorrent); a variable set here wins |
| `QUAI_SEERR_URL`, `QUAI_SEERR_API_KEY` | Seerr, Jellyseerr or Overseerr (Settings → General) |
| `QUAI_PROWLARR_URL`, `QUAI_PROWLARR_API_KEY` | Prowlarr (Settings → General), for the alerts only |
| `QUAI_GLUETUN_URL`, `QUAI_GLUETUN_API_KEY` | Gluetun's control server (`http://gluetun:8000`) and the `apikey` of a role of its `config.toml` allowing `GET /v1/vpn/status`, `GET /v1/publicip/ip`, `GET /v1/portforward` (`GET /v1/openvpn/portforwarded` on Gluetun 3.40 and before, which refuse to start with a route they don't know) and `PUT /v1/vpn/status`: the VPN on the Home's Services tile and on the Services screen, the Home's VPN tile while it is down, the VPN down alert and Restart the VPN |
| `QUAI_BAZARR_URL`, `QUAI_BAZARR_API_KEY` | Bazarr (`http://bazarr:6767`) and its API key (Settings → General → Security): the subtitles beside the files on a title's page (those for the hearing impaired said so), those missing, and Search subtitles |
| `QUAI_SPOTARR_URL`, `QUAI_SPOTARR_API_KEY` | Spotarr (`http://spotarr:3000`) and its API token (Settings → Access): listed among the services, with its version and whether it answers |
| `QUAI_RECLAIMERR_URL`, `QUAI_RECLAIMERR_API_KEY` | Reclaimerr (Settings → Integrations; scopes `candidates:manage`, `system:read`, `events:read` for Gone, and `tasks:read` for when it deletes) |
| `QUAI_MAINTAINERR_URL` | Maintainerr: its address alone, its API takes no key (`QUAI_MAINTAINERR_USERNAME`, `QUAI_MAINTAINERR_PASSWORD` for the login of a web server in front of it). It is on the Services tile and has its service tile: its version and what it is about to delete |
| `QUAI_CLEANUPARR_URL`, `QUAI_CLEANUPARR_API_KEY` | Cleanuparr (Settings → Account); on Umbrel `http://mathieu-cleanuparr_server_1:11011` |

A service set neither here nor in the console's Services page is skipped.

Signed in to the console, `/home-api/openapi.json` lists everything Quai Home answers, and to whom: the app
(through Quai Cloud), the console, the services' webhooks.

**Quai Cloud**

| Env | Default | |
|---|---|---|
| `QUAI_PORT` | `8787` | The app's API and the `/home` WebSocket (the console is Quai Home's) |
| `QUAI_APNS_KEY_FILE` (or `QUAI_APNS_KEY`), `QUAI_APNS_KEY_ID`, `QUAI_APNS_TEAM_ID` | | Apple push key (.p8) |
| `QUAI_APNS_TOPIC` | `com.mathieuletyrant.quai` | The app's bundle id |
| `QUAI_CLOUD_PUBLIC_URL` | | Address from outside, added to the pairing QR code |
| `QUAI_CLOUD_PUBLIC_HEADERS` | | Headers your reverse proxy requires from the app ([docs](docs/proxy.md)) |
| `QUAI_HOME_ID` | | The only Quai Homes served, comma-separated (the id each logs as `linked as home …`); any other is refused. A legacy token (the secret alone) also requires exactly one pinned home ([docs](docs/proxy.md#quai_home_id)) |
| `QUAI_MAX_HOMES` | | How many Quai Homes may be linked at once; past it, a new one is refused |
| `QUAI_STATUS_TOKEN` | | Turns on `GET /status` (`Authorization: Bearer <token>`): the Quai Homes linked, their versions, and those refused lately with why |

</details>

## 🛠️ Develop

```sh
pnpm install
pnpm dev           # everything below at once
pnpm dev:cloud     # Quai Cloud on :8787
pnpm dev:home      # Quai Home on :8788, linked to that Cloud, console password "dev"
pnpm dev:console   # console on :5173, through Quai Home
pnpm dev:site      # the website on :8790
pnpm check && pnpm test
```

| Path | |
|---|---|
| `packages/api` | The contract (Effect `HttpApi` + `Schema`), exported as `openapi.json` |
| `apps/home` | Quai Home |
| `apps/cloud` | Quai Cloud (Effect on Node) |
| `apps/console` | Web console (React, Vite), served by Quai Home |
| `apps/site` | The website: landing, privacy policy, support (static HTML) |
| `apps/ios` | iPhone app and Live Activities (SwiftUI, XcodeGen) |

iOS: `cd apps/ios && xcodegen generate && open Quai.xcodeproj`.

Releases are automatic from [Conventional Commits](https://www.conventionalcommits.org): merging
the release PR publishes the Docker images and uploads the app to TestFlight. The `follow-release` workflow then gives the
build to the external testers and announces the version on Discord, once it is out on TestFlight and once it is on the
App Store. The `app-store` workflow, run by hand, sends a version to the App Store review. The announcements and the App
Store need the version's texts, in `tools/releases/texts/<version>/`, added to the release PR right before it is merged.

📖 More: [the full guide](apps/site/public/llms.txt) · [behind a proxy](docs/proxy.md) · [rules for coding agents](AGENTS.md)

## 📄 License

[Apache 2.0](LICENSE). The **Quai** name and logo aren't covered by it ([TRADEMARKS.md](TRADEMARKS.md)):
a fork you ship to others needs its own name, logo and bundle id.
