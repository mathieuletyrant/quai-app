# Glossary

The words Quai's code, docs and reviews use for its moving parts. One name per thing. A word under
_Avoid_ names the same thing and shouldn't be used for it.

## The home and the two servers

**Home**. One household's media stack and everything Quai keeps for it: its services, its paired
iPhones, its flows, its journal. It has one Quai Home and a home id (the fingerprint of the Quai
Home's key). Not the app's Home tab.
_Avoid_: tenant, account, server

**Quai Home** (`apps/home`). The server that runs at home, next to the services, with their URLs
and keys. It runs Quai for its home (the domain): it calls and watches the services itself, takes
their webhooks, keeps the home's documents (paired iPhones, flows,
activities) on its `/data` volume, and serves the console. It opens one WebSocket to Quai Cloud,
to be reached by the app and to have its pushes sent. Always named in full.
_Avoid_: "home" alone for the server, the agent, the bridge

**Quai Cloud** (`apps/cloud`). The server the app talks to. It is each home's public address and
its push sender, nothing more: it relays the app's requests (the app relay) and sends the pushes
Quai Home asks for (push requests) with the APNs key. It serves no interface, calls no service and
keeps nothing: no database, nothing on disk (in memory, the homes linked and those it refused
lately). One Quai Cloud serves many homes. It refuses a Quai Home older than protocol 13
(`HomeProtocol.minProtocolVersion`), which doesn't run Quai itself, once it proved its key: its app is told to update it.
_Avoid_: the backend, the server (when it could be Quai Home)

**Home documents** (`HomeStore`). What Quai keeps for a home (iPhones, flows, running activities,
alert settings, the To fix kinds watched, hidden fixes), stored by Quai Home and read by the domain through its home link.

**Service**. One app of the media stack Quai talks to: Radarr, Sonarr, Prowlarr, qBittorrent,
Transmission, Deluge, rTorrent, SABnzbd, NZBGet, Jellyfin, Plex, Silo, Seerr, Reclaimerr, Maintainerr, Cleanuparr,
Gluetun, Bazarr, Spotarr.
_Avoid_: app, integration (that is the domain's module for a service)

**Instance**. One of several of the same **service** in a home, such as its second qBittorrent: it has its own
address and login or key, and a name that tells it from the others. A service the home has once has one
instance, and the app never says the word for it. Of a **download client** only, for now, nine at most. The first keeps its
service's id (`qbittorrent`); the next ones are numbered (`qbittorrent-2`), and keep their number when one before
them is removed. Its name is the one given to it, else its service's with that number (*qBittorrent 2*); two never share
a name or an address. In the app each has its row on the Services screen, its **service tile**, its Restart and its alerts.
In French: *Instance*.
_Avoid_: copy, duplicate, server (a **media server** is a service), container (what an instance runs in)

**Container** (`ServiceContainer`, `apps/home/src/Containers.ts`). What Docker runs a **service** in. Quai Home finds
a service's from its address: the one container the address's host names, by its name, its Compose service, an alias or
its address on a Docker network. None for a host two containers answer to, for a container two services' addresses name,
and for one another container goes out through. Docker is asked at `QUAI_DOCKER_URL`, a socket proxy that lets through
the list of containers and a restart, never Docker's socket itself; not set, no service has a container. The domain
hears which services have one, never a container's name: one gone since it was listed is said without it.
_Avoid_: docker (that is what runs it), pod, instance

**Files on another server** (`filesOnAnotherServer`). What is said of a **download client**'s **instance** whose
files aren't on the home's disks, such as a seedbox. Its downloads are followed and its torrents are in **Transfers**, but nothing it
has counts as space: neither in **Free up space** nor in the **space back**. Off at first.
In French: *Fichiers sur un autre serveur*.
_Avoid_: remote (as in the remote control of a player), seedbox (one kind of such a server)

**Download client** (`DownloadClient`, `packages/domain/src/integrations/downloadClient.ts`). The
service that downloads what Radarr and Sonarr grab: qBittorrent, Transmission, Deluge or rTorrent,
which take torrents and seed them, and SABnzbd and NZBGet, which take Usenet's NZBs and seed nothing. A home
may have several, as Radarr
and Sonarr do (a client per indexer, by priority, by tag): Quai reads every one Quai Home reaches
(`downloadClientsOf`). A download is in one of them and Quai isn't told which, so it is looked for
in each that can have it (a torrent's hash in the torrent clients, a job's id in SABnzbd, the id
Radarr or Sonarr gave the job in NZBGet; another Usenet client's job in none): the one that has it says its progress, and it is *removed* once none
has it, each having answered. The finished torrents of those that seed (`seedingClientsOf`) are read together (seed cleanups by the rules Cleanuparr has
for each, *Free up space* across them, a title taken out of the client that has it), each client
its own *Not connectable* alert, their speeds added on the Transfers tile. Everything Quai reads of a
client and asks of it goes through one interface,
each client answering in its own API and in the same words: its torrents' progress, the finished
torrents, their files, its speeds, whether peers reach it, taking torrents out. Adding a client is
writing that interface for it; what a client can't say or do is left out of it, and what needs it
does without (rTorrent deletes no file and doesn't tell whether peers reach it: no *Free up space*,
no *Not connectable*). A Usenet client's downloads are its jobs: one is in its queue, then in its
history once the client is done with it (SABnzbd's as soon as it has all of it, while it repairs and
unpacks; NZBGet's after that); Quai reads both, and a job is *removed* once it is in neither.
SABnzbd takes its jobs one at a time, so its speed is one job's; NZBGet tells no job's speed: a
job's is what it took over the time it spent downloading. Their jobs are listed in **Transfers** as
torrents are, queued, downloading, paused or processing, never seeding, with no ratio and no tracker. They send nothing,
have no finished torrent (no seed cleanup, no *Free up space*, no torrent on a title's page) and no
*Not connectable* alert. NZBGet counts what it took for the **Transfer readings**; SABnzbd counts
nothing Quai reads. A download client takes a login, which it may do without, where the other
services take a key; SABnzbd takes a key too. Transmission has no category: a torrent's is the last folder it downloads to, as Radarr,
Sonarr and Cleanuparr take it, and its labels are its tags. Deluge's category is its label (the
Label plugin's), rTorrent's its label too (`custom1`); neither has tags. Deluge is read through its
Web UI, which has a password and no user name; rTorrent through the web server in front of its
XML-RPC (`/RPC2`, or the path its address names), whose login it takes.
An app from before Transmission reads the services' names strictly: Quai sends the later download
clients' only to an app that says it reads them (`AppReads`, the `x-quai-reads` header), and leaves
the rows that name them out for the others; the Usenet clients', only to an app that says it reads them.
_Avoid_: torrent client (for a download client, whichever it is), downloader, qBittorrent (for whichever the home has)

**Library service** (`LibraryServiceApi`, `packages/domain/src/integrations/libraryService.ts`; its
name on the wire is `LibraryService`). The service that holds the titles of one kind and has them
downloaded: Radarr the movies, Sonarr the series. What every one of them answers goes through one
interface, each in its own API and in the same words: its titles, one title, its files and what they
were imported from, its queue, its disks, the profiles, root folders and tags a title is added or
edited with, adding a title, deleting it, editing it, its commands, its release search and a grab,
a download's manual import and taking it out of the queue. Where a title's kind decides the
service, Quai picks it by that kind (`libraryServiceOf`), and no module outside
`integrations/` writes one of its paths: adding a library service, or a service's next API, is
writing that interface for it. What only one of them has stays its own: a series' seasons and
episodes are read in Sonarr's module.
_Avoid_: arr (Prowlarr and Cleanuparr are *arr too, and hold no title), media manager

**Media server** (`MediaServer`, `packages/domain/src/integrations/mediaServer.ts`). The service the
home watches its titles on: Jellyfin, Plex or Silo. A home may have several: Quai reads every one
Quai Home reaches (`mediaServersOf`), Jellyfin first, then Plex, then Silo. Everything Quai reads of
a server and asks of it goes through one interface, each server answering in its own API and in the
same words: what plays on it now (where, for whom, and of which title), the viewers it names, its remote control, the titles it got
last and a series' episodes (what makes a download *Ready to watch*: with several servers, once any
has the title), and what the home watched on it (For you). Adding a server is writing that interface
for it; what a server can't do, it refuses in words. A playback's key names Plex
(`playback:plex:<session>:<item>`) or Silo (`playback:silo:<session>:<item>`), Jellyfin's names
none: its buttons go to the server it plays on. Plex takes a key like the others: its owner's token.
It has no Play/Pause toggle, so Quai sends the one the playback as last read calls for, to the player
through the server, for a player Plex says it can command (`/clients`) alone; its Stop ends the session
from the server, which Plex does with a Plex Pass only, and isn't offered for a session Plex named after
its app's token (`token=…`): the app would play on. Silo takes an administrator's API key, and is
read through its own API, not its Jellyfin-compatible one (which shows the key's own plays alone,
and has no remote control): Silo names a title by the id it is known by (`movie-tmdb-603`,
`series-tvdb-371980`, `episode-tvdb-371980-2-3`), so Quai asks for the title of a lookup by those
ids rather than among the latest. It has no toggle either: Pause or Resume, as the playback last
read calls for, and Stop, each an administrator's command applied once. An app from before Plex
reads the services' names strictly: Quai names Plex only to an app that says it reads the media
servers after Jellyfin, and Silo only to one that also says it reads Silo (`AppReads`).
_Avoid_: player (that is what a server plays on), streaming server, Jellyfin (for whichever the home has)

**VPN** (`VpnService`, `packages/domain/src/integrations/gluetun.ts`). The tunnel a home's download
client goes out through, kept by Gluetun: a service like the others, read through its control server
with the key of a role of its `config.toml` (a route the role leaves out answers 401, and what Quai
reads from it is left out). Quai reads whether it runs (*up*, else *down*, in Gluetun's word:
stopped, starting, crashed; or *no way out*: Gluetun says it runs but has neither an address nor a
forwarded port, so nothing shows that anything goes through it, WireGuard being silent. Gluetun looks
its address up once each time its tunnel starts: a lookup that failed leaves a working VPN without
one, which its forwarded port then shows is up), where it comes out (its address, and its city and country when Gluetun
found them) and its *forwarded port* (the port the VPN's provider sends to Gluetun, none for a
provider that forwards none; read from `/v1/portforward`, else from `/v1/openvpn/portforwarded` on Gluetun 3.40 and before), on Gluetun's tile at the top of the Services screen, which unfolds to the address and the port (`VpnState`;
an app from before it reads `ServiceState.details`, under Gluetun).
On the Home, up it is a line of the Services tile, with where it comes out. Down, that line says so
and the *VPN tile* comes before every other tile, in Gluetun's word and since when: it opens the
Alerts, where **Restart the VPN** is. It isn't one of the Home tiles an iPhone arranges.
An app from before the VPN reads none of it: Quai names Gluetun, VPN down and its button only to an
app that says it reads them (`AppReads`), and such an app's settings and notifications leave VPN
down as the home and the iPhone have it.
_Avoid_: tunnel alone, proxy, Gluetun (for the VPN itself: Gluetun may answer while its VPN is down)

**Service settings** (`ServiceSettings`). Each service's address and key, as Quai Home uses them:
from an environment variable (`QUAI_RADARR_URL`…), which wins, or from the console's **Services
page**, saved in `/data/services.json`. A change applies at once; the Cloud never hears of it. A key is write-only: the console shows
that one is set, never its value.

**Access headers** (`AccessHeader`, `parseAccessHeaders`). The headers a reverse proxy wants before it
lets a request through (a Cloudflare Access service token, a Pangolin or Authelia header token):
`Name: value` pairs, their values secrets. Quai Cloud's (`QUAI_CLOUD_PUBLIC_HEADERS`) are those the app
sends it, carried by the pairing QR code. A service's (`QUAI_RADARR_HEADERS` on Quai Home, which wins, or the
Services page's Access headers) are those Quai Home sends with every call to that service, beside its
key; they never leave Quai Home, and the page shows their names only.
_Avoid_: custom headers, proxy headers, auth headers

**Web addresses** (`webUrls`, `WebAddresses`). Where an iPhone opens a service's own site: its
address at home (`webUrl`, `QUAI_RADARR_WEB_URL`), then from outside (`publicUrl`,
`QUAI_RADARR_PUBLIC_URL`, behind the user's own proxy or tunnel). Not the address Quai Home calls
the service at, often a name only Quai Home reaches. Set in the environment, which wins, or the
Services page's Sites, even for a service the environment sets. The app opens the first that
answers, else the last (`addressToOpen`): the Services screen's sites, a title's page in Radarr or
Sonarr.
_Avoid_: link, URL alone, web UI

**Console** (`apps/console`). The web pages to set Quai up, served by Quai Home behind its
password (`QUAI_HOME_PASSWORD`, a 30-day session cookie). Its own routes are Quai Home's
(`/home-api`, `HomeConsoleApi`); the rest (`/console-api`) are the domain's, answered in place.
_Avoid_: dashboard, admin

**Console relay** (`LocalHome.console`, `answerRelayed`). Quai Home answers the console's
`/console-api` requests with the domain's own routes, in place, its session checked first: they
never leave home, and the Cloud relays no console path.

**Domain** (`@quai/domain`, `packages/domain`). Everything Quai does for one home: its integrations,
its flows and engine, its alerts, its journal, the app's pages. One package, so Quai Home can run it
at home and Quai Cloud only carry what comes out of it. Quai Home runs it on its home answered in place
(`LocalHome`).
What an image adds around it (its HTTP server, the WebSocket, APNs) stays in its app.
_Avoid_: core, shared

**App relay** (`AppRequest`, `AppResponse`). Quai Cloud passes the app's requests to the home their
device token names, over the home link, and sends back what Quai Home answered: the console relay
the other way round. The Cloud reads the home id and the path, to relay the API's routes only, and
nothing else. A pairing carries a code and no token: Quai Home tells the Cloud the hashes of its
open pairing codes (`PairingCodes`), so the request finds its home.

**Push request** (`PushRequest`, `BroadcastRequest`, `OpenChannel`, `CloseChannel`, `PushResponse`).
Quai Home asking Quai Cloud for one thing of APNs: a push it built (a Live Activity's start, a
notification) to one iPhone's APNs token, a Live Activity's update or end broadcast on its channel,
a channel opened or closed. The Cloud does it with the APNs key and answers what APNs said, within
a limit a minute per home.

**Home link** (`HomeLink`, `LocalHome`). What the domain reaches its home through: the calls to
its services, the watches, the documents, the journal, the events. Quai Home answers it in place
(`LocalHome`): nothing crosses a WebSocket and the home is never offline. Features don't call
through it themselves: their calls go through `HomeReads`, the watches through the Hub. Not the
WebSocket between Quai Home and Quai Cloud (`HomeLinks`, the messages of
`packages/api/src/Home.ts`, `HomeProtocol`), which only carries the app relay and the push
requests.

**Home app** (`HomeApp`, `DomainLive`). One home's services and routes on its own link: stores,
engine, Hub, journal, the whole API and the console relay. Quai Home builds it. Quai Cloud's
`Homes` only finds where each request of the app goes: an iPhone's by its device token, a pairing
by its code; with no home to send it to, 503, but the Cloud's own `/api/health`.

**Home read** (`HomeReads`). A call the domain makes to a service, through its home link, when it
needs the answer now: a GET (`read`, `all`) or a write (`write`). One policy for all of them: Quai Home gone
is *offline*; a service that didn't answer as expected is *unavailable* (None, logged with its
service and path, never what it answered), or a refusal in words for a write. Reads of the same
GET at once share one call, and its 2xx answer serves those that follow for as long as the read
itself says (`Read.keptMs`), the same for every reader: a minute (`answerKeptMs`), a few seconds for
what moves and is followed (`movingAnswerKeptMs`: the queues, the torrents), 10 minutes for the
heaviest and what moves least (`slowAnswerKeptMs`: the libraries, what's missing, the grabs,
Cleanuparr's settings). A write forgets every answer kept, and a service's webhook
that service's: what changed is read again. A pull's request, whichever list it is for, and one that acts (anything but a GET) take no answer read before them (`ReadSince`).

**Watch**. A GET Quai Home polls on its own, every few seconds to an hour, while a flow needs it
(or the journal: Cleanuparr's removals, while Quai Home reaches it; or a **Share** sent through Quai,
while its Identification runs), sending a snapshot when the answer changes. The Hub sets the list.
_Avoid_: subscription, poller

**Worked-out list**. A list Quai Home works out and keeps, again after an action that changes it
(its own, at once; another screen's, a *home change*, for its next reader) and on a pull, and that every screen reads as it is; so does a notification of
*To fix*: what the app shows and what is notified come from one working out (the requests waiting
notify from the request flow's watch). One something comes from while nobody looks is also worked
out at its own pace: *To fix* (every 2 minutes: its notifications) and Upcoming's own reads (every
10 minutes: the space back remembered at night). One that is only shown is worked out when it is
read and the one kept is too old, and reads nothing while nobody looks: the requests waiting (kept
2 minutes), *Free up space* (15 minutes) and *For you* (an hour). Upcoming's deletions and
removals are the To fix list's. A service that didn't answer keeps its last items, with since when it is
silent.
_Avoid_: snapshot (a watch's), cache, kept list

**Home change** (`HomeReads.writtenSoFar`). What something done in Quai has just changed at home: a write
to a service that came back, whichever screen, notification or Live Activity it came from. A
*worked-out list* says which services' writes it follows (all of them, for *To fix* and *Free up
space*): one worked out before such a write is never served again, and its next reader has it
worked out. What a service changes by itself (a webhook) only forgets its kept answers.
_Avoid_: event (a service's), action (a Live Activity's button)

**Offline** (`HomeOffline`, 503). Quai Home and Quai Cloud aren't linked (no `QUAI_CLOUD_URL`, the
Cloud down, or the link dropped during the request). Nothing can be read: the whole answer fails,
it is never a partial one. The console says "Quai Cloud isn't reachable".

**Update required** (`UpdateRequired`, 503). Quai Cloud refused the home's Quai Home at its
handshake for its protocol: one of the two is too old for the other (`outdated`: `quaiHome` or
`quaiCloud`). The app is told which to update, in words, instead of *offline*, while the Cloud
remembers the refusal (`Refusals`: in memory, a day after the last try, forgotten at the next
Welcome). An app from before it shows the message all the same.
_Avoid_: outdated home, incompatible

**Update available** (`HomeUpdate`, `homeUpdate`). A newer Quai Home is out: the Quai Cloud that
last welcomed it is on a newer release (they are released together). The console says so above
every page, the app in Settings → About. A build that isn't a release (`dev`) never has one.
_Avoid_: new version, upgrade

**Link diagnostics** (`LinkDiagnostics`, `CloudLink`). How Quai Home's link to Quai Cloud has gone
lately: since when it is up, why it last dropped, why the Cloud refused it and when it tries again,
the tries since the last Welcome. Shown in the console's Settings → This home, with **Copy
diagnostics**, the text to paste in a bug report (the app's own are in its *report*).

**Report** (`ReportFile`, `HomeReport`, `GET /api/report`). The file a user shares when something
goes wrong, made by **Share report** in the app's Settings → Help (or Get help, before pairing): one
text file with the app's diagnostics, its logs, iOS's errors about the app since it opened, the
crashes and hangs iOS reported (MetricKit, `CrashReports`), and Quai Home's part, read then behind
the iPhone's token: its logs and the journal's last page, every kind (the iPhone's disk full: its
diagnostics alone, as text). Made on the iPhone when asked
and sent only where the user shares it: nothing goes anywhere on its own. Never a token, a key or a
password: Quai Home takes out each secret it held since it started, and what has the shape of one,
before it answers (`redact`); the app takes out its token. Not a *pending report*.
_Avoid_: bug report (what the user writes), telemetry, crash log

**Logs** (`AppLog`, `HomeLogs`, `HomeLogLine`). What a program writes about itself, for a report:
the app's, on the iPhone (each call to Quai Cloud and how it went, launches, pairing; two files of
512 KB, across launches), and Quai Home's, what its container prints (`docker logs`), its last 2000
lines kept in memory since it started. Not the *journal*, which tells the home what Quai did.

**Cloud status** (`GET /status`, `QUAI_STATUS_TOKEN`). What a Quai Cloud tells whoever runs it, with
its token: the Quai Homes linked (id, version, protocol, since when) and those refused lately.
Only what it holds in memory; without the token, no such page.

**Community Worker** (`deploy/cloudflare-community`). Ours alone, apart from Quai Cloud: every 30 minutes it reads the
hosted Cloud's status and tells our Discord its version, how many homes are linked, how many run each
version and protocol, and each *new home* (linked for the first time, known by a hash of its id). Never which home.

**Unavailable** (`unavailable: [...]`, a 200). Quai Home is linked, reaches the service, but the
service didn't answer as expected this time (timeout, refused call, non-2xx, unreadable body). The
other services still show. A service Quai Home doesn't reach at all is neither: it is skipped.
Not the *service down* alert, which is unavailable for minutes in a row.

**Demo home**. A home with no stack: Quai Cloud linked to a fake Quai Home answering from recorded
responses, on demo.quai.stream, for whoever tries Quai before installing Quai
Home (the site says how). Everyone on it shares it: what one sets for *this home*, the others see. Its trackers are made up (`demoTrackers`: Aurora, Lantern, Old Reel), so
its Trackers tile names no real site. Paired with the code `QUAIDEMO`, by any number of iPhones at once; it pushes with the
hosted Cloud's APNs key, so a flow's Test shows a Live Activity.

**Review home**. App Review's own demo home, on review.quai.stream: the same
made-up home in a container apart, so no visitor changes what a reviewer sees nor takes its Live
Activities' channels. Its code is a secret (`QUAI_REVIEW_CODE`), told to Apple alone in App Store Connect's review notes.

## iPhones

**iPhone** (`Device`, `DeviceId`). An iPhone paired with a home: the app on it, its notification
and push-to-start tokens, its Live Activities' channels, its preferences. The code says *device*, words people read say *iPhone*.
_Avoid_: device in UI text, client, phone. A *player* (a TV, a box) is never an iPhone.

**Pairing** (`PairingCode`). Linking an iPhone to a home: the console shows a short-lived code and
its QR link, the app sends it back and gets its device token.

**Device token** (`DeviceToken`). An iPhone's bearer token, `<home id>.<secret>`, kept by its home
as a hash only. The home id routes the request; the secret is checked by that home. Tokens issued
before Quai Cloud served several homes are the secret alone: the linked home that holds it answers.

**Device key** (`deviceKey`, `DeviceKey.swift`). The Ed25519 key pair an iPhone makes at pairing:
the private key never leaves the iPhone (its Keychain, this device only), its home keeps the
public one on the iPhone's document. An iPhone paired by an app from before has none, and is known
by its device token alone until it is paired again: Delete is refused to it.

**Signed request** (`RequestSignature`, `InvalidSignature`). A request of an iPhone that has a
device key: it carries the iPhone's clock, a nonce and the key's signature of the request (method,
path, time, nonce, the body's hash). Its home answers it once, and only within 5 minutes of its
own clock: Quai Cloud, which carries the requests, can't make one or play one again. One
that fails is `InvalidSignature`, with what to do, never `Unauthorized`: the iPhone is still
paired.

**iPhone preferences** (`DevicePreferences`). What one iPhone chooses for itself, in the app: what
it is notified of (alerts, fixes, gone, today's releases), its Home tiles, the **Seerr lists** of its Search tab, its requester. Its flows are its own, not
preferences.

**This home / This iPhone**. The app's words for whose a setting is. *This home*: the same for every
iPhone, set from any of them (which alerts Quai watches and their thresholds). *This iPhone*: its
own (its notifications, its flows, its Home tiles, its requester).

**Notify me when**. The section of Settings → Alerts, To fix, Upcoming and Spotted where this iPhone chooses,
kind by kind, what notifies it. Off: no notification on this iPhone; what it is about still shows
in the app. Each kind has one name, the same on every screen: *Service down*, *Disk low*, *\*arr
health*, *Not connectable*, *VPN down*; *Planned deletion*, *Import blocked*, *Stuck removal*, *No source*, *Not monitored*, *Low ratio*,
*Ratio back*;
*Planned deletion*, *Stuck removal*, *Seed cleanup* (gone); *Today's releases*, with its time; *Spotted*.

**Home tiles** (`homeTiles`, `HomeLayout`). The tiles of the app's Home tab (Upcoming, *Added to
library*, Wanted, *Downloaded*, the home's first **Seerr list**, *Spotted*, Storage, Services, Transfers, Trackers), on the **Board** and in the order an iPhone chose, without the ones it removed,
each *large* (the whole width) or *small* (half of it: two small tiles in a row share it, a small one
before a large one stays alone on its half; Added to library and Wanted small until chosen otherwise).
Collections, whose large tile has two side by side and whose extra large one four, and a tile of posters (a Seerr list's, *For you*, Spotted's posters, Added to library, Downloaded) have a third size, *extra large*: two rows (of four posters) where a large one has one (`HomeTiles.extraLarge`; large to an app from before). Nothing scrolls inside a tile: a swipe there changes the board. Large or extra large, its header opens its list and each poster its title (its *Title page*, or its *Title preview*); small, the whole tile opens its list.
Added to library, Downloaded and Wanted open their titles on a screen of their own (`TileTitles`), newest first: the **Library**'s order and filter stay the iPhone's.
A **Seerr list** has a tile of its own (`seerr:trending`), added from the **Tile gallery**: the first one of the home is on every Home until its iPhone chooses, where *For you* was, and For you is a tile to add from the gallery.
On a wide screen (iPhone Duo open, an iPhone on its side) the Home has two columns, and the whole width is a
column's: the same order, left then right.
Arranged on the Home itself: a tile's long press resizes or removes it (*Remove*), moves it to another board, opens the **Tile gallery**, or edits the Home (*Edit Home*, also last in the **Screens menu**), where tiles
are dragged onto one another to move. Some tiles have several *views* (Upcoming: list, calendar; Trackers: downloads, ratio; Transfers: 24 hours, speeds; Storage: now, trend (large only), what fills it; Spotted: posters, latest (large only); Services: all, and a **Service tile** for each service the home has (small only)), each a tile of its own (`upcoming:calendar`): two views of one tile can be on the Home at once, and a tile's long press shows it as another of its views, in its place (its views listed there, the one it has checked, as its sizes are: *Small*, *Large*, *Extra Large*). A Seerr list's tile is shown as another Seerr list the same way; For you isn't one of them. Part of its preferences. A tile with nothing to show stays out wherever it is placed, but Services, which always
has the services' state to show. To fix, Requests and Alerts aren't tiles: they are the Home counts.
Nor is the VPN tile arranged: it is there only while the VPN is down, before the others (VPN).
_Avoid_: dashboard, widgets; variant (a view)

**Show** (`HomeTiles.notShown`, `TileChoice`). In a **Home tile**'s long press, what it shows, each thing checked while
it does: the measures of the **Machine**, the trackers of Trackers. All of them until an iPhone unchecks one; what it
unchecked is what is kept, so a new tracker shows by itself. The last one checked stays: a tile with nothing is
removed. Another view of the tile keeps them. With a Quai Home from 3.57.0. In French: *Afficher*.
_Avoid_: filter, customize, columns

**Service tile** (`ServiceTile`, `services:radarr`). One service, or one **instance** of it (`services:qbittorrent-2`), on the Home, a view of the Services tile: a
small tile in the service's color with its version (the later one it can be updated to, in green with an arrow),
one figure and two lines more, from what the service says of itself (`ServiceFigure`: Radarr's movies, wanted
and size; a torrent client's torrents, seeding and size, a Usenet client's jobs in queue and size; a media server's movies, series and episodes…). None
of it is live: no speed, nothing playing. *Down* and since when, for a service that doesn't answer; *Up*, for one
that says nothing of itself (Silo); Gluetun's shows where its VPN comes out, its address and its port. Read with
the Services tile, in the same call. It opens the Services screen; a download client's opens **Transfers**
(with a Quai Home before 3.46.0, Services).
_Avoid_: service card, service widget

**Tile gallery** (`TileGallery`). Where an iPhone adds **Home tiles**: every tile with each of its views, drawn as
the Home draws it now, at the size chosen at its top (*Small*, *Large*, *Extra Large* for the tiles of posters); the size a tile has on the Home is marked, and another one gives it that size. Under *Seerr*, a tile for each **Seerr list** of the home, then *For you* and *Collections* (**Collection**); last, **Machine**. Views that draw the same now (Transfers' with a Quai Home
that keeps no **Transfer readings**, Trackers' before its downloads are counted) are one tile. A tap on + adds one
at the end of the board on screen, at the size it is drawn. Opened from a tile's long press (*Add a Tile*) and by + while the Home is edited. A
tile removed from the Home is added again there.
_Avoid_: hidden tiles, widget picker

**Screens menu** (`ScreensMenu`, `MenuScreen`). The button beside the Home's title: the screens Home tiles open, reached
whatever tiles the iPhone keeps: Upcoming, Transfers (in a home with a download client), Storage, Trackers, Services,
and Spotted (with Spotarr); then *Edit Home*. Not there while the Home is edited.
_Avoid_: shortcuts, navigation, more

**Board** (`HomeTiles.boards`, `HomeLayout.boards`). One screenful of **Home tiles**: the Home shows one board at a
time, and a swipe left or right, anywhere on it, goes to the next or the one before. An iPhone has one board until it
makes a second: a tile's long press moves it to a new board or to another one (*Move to New Board*; with several to choose from, *Move to Board*, then *Board 2* or *New Board*);
while the Home is edited, a tile dragged to an edge and dropped moves to the board on that side, the new board coming
after the last. Dots at the Home's foot, over the tabs, one a board, once there are two: a tap goes to one, a tile dropped on
one moves there. A tap on the Home's tab, the Home on screen, goes back to the first board. A board left with no tile shown goes, its hidden tiles kept on the board before it; one whose tiles
have nothing to show isn't shown. The Home counts and the VPN tile are on no board: they stay over all of them. Boards
have no name. This iPhone's, kept with its Home tiles by a Quai Home from 3.45.0; an older one keeps one board.
_Avoid_: page (a title's, a tracker's), screen, tab, dashboard

**Widget**. What Quai shows outside the app, on the iPhone's Home Screen or Lock Screen, placed and arranged in iOS: one of
Upcoming, Requests, Storage or the **Home counts**, or the search, which only opens it. One that has a **Home
tile** shows what the tile shows. A tap opens its screen in Quai (`quai://open/requests`). Always in Quai's own colors, whatever the **Theme**. Not a tile, which is
inside the app, nor a **Live Activity**, which is kept up to date by pushes.
_Avoid_: tile (the Home's), Home Screen tile, complication

**Transfers** (`Transfers`, `TransfersTile`, `TransfersView`). The Home tile of what the home's download clients take
and send now, named in its header (the only one's name, or how many: *2 clients*): their speeds, down and up, added up over every client that answered, whatever the
torrents are (one added by hand, with no **Download** behind it, counts). Idle when nothing moves;
the client's name when none answers; no tile in a home without a download client. Large, it also
counts their torrents by what each does now: downloading, seeding, *stopped*. With the **Transfer
readings**, it draws the last 24 hours, a bar an hour (what was sent up from the middle, what was
taken down from it), with what they add up to: large, between the speeds and the counts; small, in
place of the speeds; the speeds alone are its other view (**Tile gallery**), and the small tile's whenever no client answers. A followed
tile (**Follow**). It opens the screen of the same name: every torrent of the download
clients (`Torrent`), finished or not, each with what it does now (*downloading*, *seeding*, *paused*
or *error*: queued, checked or stalled, it is still downloading or seeding), how far it is, its
speeds, the time left, its size, its ratio, its tracker, and its client in a home with several (the same torrent in two **instances** is two rows);
shown all, or those downloading, seeding or *stopped* (paused or in error); searched by name or
tracker; sorted by activity
(what comes down first, then what goes up) until the iPhone chooses another order; followed too.
A swipe right on a torrent *pauses* it or *resumes* it, a swipe left *removes* it from its client with its files,
after a confirmation (not rTorrent's, which deletes no file); a long press offers the same. A removal is in the journal.
A row of a **title's torrents** opens it on that title's alone, a chip taking the title off.
In a home with Usenet and several download clients, a client's **Service tile** opens Transfers on
that instance alone, its chip taken off to see them all. A list of Usenet jobs alone says *All*,
*Downloading*, *Processing* and *Paused*, with no upload speed, seeding or ratio.
A **job stage** says what a Usenet client does now. *Queued* waits to download. *Processing*
starts once the client has the files, including the wait to process them, and ends when it
finishes or fails. A processing job has no actions. Its percentage, when known, is the current
stage's alone. SABnzbd lists these jobs in history, NZBGet in the queue. Jobs and torrents together
are counted as transfers. In that mixed list, *Downloading* includes queued and processing jobs. With
a Quai Home before 3.46.0, the tile and those rows open nothing.
_Avoid_: downloads (a **Download** is a title's), speeds (for the tile), traffic

**Transfer readings** (`TransferReadings`, `TransferHour`). What the home's download clients sent and
took, hour by hour, kept for good by Quai Home (from 3.50.0). Each client counts the bytes it sends
and takes (since it started, or ever for Transmission); Quai Home reads these counters every 5
minutes and gives what they added since to the hour of the read, every client's together. A counter
lower than before is a client that restarted: it counts from zero. Nothing is given to an hour the
first time a client is read, nor after more than an hour without a read (Quai Home was off): what
moved then is no hour's. The counters are kept in the same document as their hours, so one is never
written without the other. The **Transfers** tile shows the last 24 hours; none while no hour of them
was kept.
_Avoid_: traffic, volume, transfer history

**Machine** (`Machine`, `MachineTile`). The machine Quai Home runs on, and its Home tile: how much of its processor
(*CPU*, every core's together) and of its *Memory* is in use now, its *Temperature*, and what it takes and sends on
its *Network*, down and up. Quai Home reads it by itself, from its kernel's counters (`MachineCounters`): no service is asked. In use
leaves out the time spent waiting for a disk, and the memory the disk's cache gives back when asked. The temperature is the processor's hottest sensor, always in degrees
Celsius; a machine that says none (a virtual one) has none. The network is the
one of the interface the machine goes out by, everything on it (the home's own network too), and is there only once
the machine's counters are mounted in Quai Home (`QUAI_MACHINE_NET_DIR`). Small, two rings, the temperature at the top and
the two speeds; large, each over its last 24 hours, from the **Machine readings**. An iPhone chooses which of these
measures it shows (**Show**). On no Home until added from the **Tile gallery**, which
offers it with a Quai Home from 3.56.0 that can read its machine. Followed (**Follow**); it opens nothing.
In French: *Machine*, *CPU*, *Mémoire*, *Température*, *Réseau*.
_Avoid_: server (Quai's, or a media server), host, system, NAS; bandwidth

**Machine readings** (`MachineHour`, `machine/readings`). What the **Machine** did, hour by hour, each hour its
average: the last 24 hours, kept by Quai Home. Its counters are read every 5 minutes, and what it did since goes to the
hour of the read; nothing the first time Quai Home reads them, nor after more than an hour without a read. An hour
nothing was kept for isn't one at zero: the curves break over it.
_Avoid_: history, metrics

**Follow**. A screen reading something again every few seconds while it is shown, and only then: the
Home follows its Transfers and its **Machine** tiles, and Transfers its torrents, every 5 seconds; the two tiles are read at the same time, one that takes long to answer not holding the other. What is followed stops being read once its screen
is covered, its tab left or the app behind. A followed tile says so by the dot at the end of its
header (`FollowDot`).
_Avoid_: live (the Live Activities', the Live bar's), poll, watch (a **Watch** is Quai Home's)

**Home counts** (`HomeCount`, `HomeCountsRow`). The row under the Home's title, only when something
needs you: "2 to fix", "1 request", "1 alert", each a button to its screen (To fix, Requests,
Alerts). A count at zero isn't shown; with nothing to count, there's no row.
_Avoid_: badges, notifications

**What's new** (`WhatsNew`, `WhatsNewView`). The small screen that tells an iPhone what an update brought:
its latest novelties it hasn't seen, four at most. It opens by itself once, at a launch that nothing else asked for
(not a notification, a link, a Live Activity), never on a first install; Settings opens it again, under the app's
version. Not an *update available*, which is a newer Quai Home being out.
_Avoid_: changelog, release notes, news

**Novelty** (`Novelty`). One thing What's new tells: an icon, a title, a line. A feature worth opening the app for,
never a fix. One that came with a Quai Home version (`needsHome`) isn't told before the home runs it.
_Avoid_: feature (what it tells about), announcement, tip

**Playback** (`RunningPlayback`, `Playbacks`). What plays on one of the home's media servers now: its
title, its **Player**, its app when the server names one besides (*Apple TV*, *Plex Web*), its **Viewer**, its
video and its audio, each with its **Play method**, and the buttons its player takes, none for one that
can't be controlled. The app lists every one (the **Live bar**, *Live now*, the Activity tab), whatever the
flows follow and with none on: a flow's viewers, players and buttons shape its Live Activities alone.
_Avoid_: session, stream (its video or its audio), now playing

**Play method** (`PlayMethod`). How a media server sends a playback's video, or its audio: *Direct play*, the
file as it is; *Direct stream*, the stream as it is in another container; *Transcoding*, converted: the file's
own format is then said with the one sent instead (`4K · HEVC → 720p · H.264`).
_Avoid_: remux, copy, decision (the servers' own words), conversion

**Player** (`player`). A TV, a box, a browser a media server plays on, by the name the server gives
it (Jellyfin's devices, Plex's; Silo's apps, as its plays name them). A playback says the player it
is on, and a playback flow can follow some players alone (its filter's `players`; none named is
every player), as it follows some **Viewers** alone. Never an iPhone of Quai's.
_Avoid_: Jellyfin device, device (an iPhone's word in code), client

**Viewer** (`viewer`, `FollowedViewers`). Who plays a title on a media server: the server's own
account, by the name the server gives it (Silo's profile). A playback whose server names none shows
none: it is *Not named*. A playback flow chooses the viewers it follows (its filter's `viewers`),
in its editor, among those the home's media servers name: its Live Activities are theirs alone. The
app shows every **Playback**, whoever plays it. None chosen is *Everyone*, not named included. Not a **Requester**, who is Seerr's, nor someone of the house with an iPhone.
_Avoid_: user (whose: Seerr's, the server's?), watcher, account, Unknown (for one not named)

**Language**. The language the app is shown in: English or French, the iPhone's own, or the one chosen for Quai alone
in the iPhone's Settings → Apps → Quai → Language. Quai has no setting for it. Dates and numbers follow it. The
app tells its Quai Home (`language`, with its time zone, and `Accept-Language` on each request), which writes that
iPhone's answers, notifications and Live Activities in it; an iPhone that never told, or a language Quai isn't in:
English. Two iPhones of one home can each read their own. The console follows the browser's language the same
way (`apps/console/src/text.ts`), and what Quai Home answers it comes in that language too.
_Avoid_: locale (that is how a number or a date is written), translation setting

**Text** (`apps/ios/Shared/Localizable.xcstrings`, the catalog; `say`, `packages/api/src/Language.ts`). Words Quai
wrote that a person reads: a label, a sentence, a unit. The app's: its English is its key, as the code writes it
(`String(localized: "Wanted")`, or a literal given to SwiftUI); the catalog holds its French, and both forms of a
plural. The console's: one JSON per language (`apps/console/src/texts/en.json`, `fr.json`), a text under the same key in each, read with `tell("key")` (`apps/console/src/text.ts`).
Quai Home's and Quai Cloud's (a notification, a journal line, a fix, a step of a built-in flow, a refusal): written in both languages
in one JSON per language (`packages/api/src/texts/en.json`, `fr.json`), said by its key (`say("key")`), kept so, in the journal too, and read in one language only where it
leaves for someone (a route's answer, a push). A sentence is one text, never pieces put together. What a service
says (a title's name, a release's rejection) is not a text, nor what a person typed (a flow's name they chose). The
French for this glossary's words is in [French words](#french-words): one French word per term, as here.
_Avoid_: string, label (a text of one kind), wording

**Appearance** (`Appearance`). How the app is drawn on an iPhone: *Automatic* (as the iPhone is,
Settings → Display & Brightness), *Light* or *Dark*. Chosen in Settings → On this iPhone, kept on
the iPhone alone: its home never sees it, so it isn't one of its iPhone preferences. The icon and the
Live Activity follow the iPhone whatever the app is set to.
_Avoid_: theme (its colors, below), mode, design

**Theme** (`Theme`, `ThemeChoice`). The app's colors on an iPhone: its background, its tiles and its
*accent* (what can be pressed, what is selected, today) together, each with a light and a dark value, so
it goes with any Appearance: *Quai* (its own look), *Midnight*, *Cinema*, *Forest*, *Plum* or *Paper*. What
a color says (to fix, an alert, all good, a service's logo, a flow) is the same in every theme. Chosen in
Settings → On this iPhone, kept on the iPhone alone, as Appearance is; the icon, the Live Activity and the **Widgets** stay Quai's.
_Avoid_: skin, palette, color scheme

**Custom color** (`customColor`). The accent an iPhone picked in place of its theme's, kept when the theme
changes; shown lighter on a dark screen, or darker on a light one, only as far as it takes to read.
_Avoid_: tint, accent color

**Requester** (`seerrUserId`). The Seerr user an iPhone requests titles as, through Seerr, chosen in
Settings → *Add or request*'s menu, each user's name over *Request via Seerr* ("Seerr · Sam";
shown while Seerr lists its users, or once one is chosen); one that chose *Radarr & Sonarr* (*Add directly*) *adds*
them instead.
_Avoid_: Nobody

## Flows and Live Activities

**Flow** (`Flow`). The description of one kind of Live Activity: its subject and
filter, its steps, and when it ends. Each paired iPhone's own: it starts with its copies of the
built-in flows (Download, Playback, Requests), edits, deletes and resets
them, makes its own from the same pieces, and its activities go to it alone. The engine runs every
iPhone's flows, each by its owned id (`<deviceId>:<flowId>`).
_Avoid_: automation, rule, workflow

**Subject** (`FlowSubject`). What one activity follows: a title's download (*media*), a media server's
*playback*, or a Seerr *request*.

**Step** (`FlowStep`). One stage of a flow, entered by one catalog event, with what it shows
(progress, timer…) and the actions it offers. 1 to 6 per flow.

**Event** (`EventType`, the catalog). Something a service did, normalized by its integration
(`media.grabbed`, `playback.started`, `request.pending`). A *step event* moves an activity to its
step; a *data event* only updates the current step's values. Not a journal line, and not a service's
own events (Cleanuparr's `QueueItemDeleted`).

**Downloaded** (event) (`media.downloaded`). The step event of a download its download client has all of:
no service says it, it is the client's progress reaching 100 %, when Radarr or Sonarr starts
importing. The built-in Download flow's *Importing* step starts on it. Not *Imported*
(`media.imported`: Radarr's or Sonarr's import done), which a flow with no step of its own on it
takes as Downloaded: a download no client is read for (a Usenet client's other than SABnzbd and NZBGet), or imported between two readings.
_Avoid_: completed, download finished

**Action** (`ActionType`). A button a step offers on the Live Activity (Play/Pause, Stop, Approve,
Decline), run by the service through Quai Home. Not a fix's buttons.
_Avoid_: intent, command

**Activity** (`Activity`, `RunningActivity`). One run of a flow for one subject, kept by Quai Home:
its step, its values, its tone (*active*, *stalled*, *done*). At most one per flow and subject,
so one per iPhone whose flow follows it.

**Remove** (`removeActivity`). Taking a title on its way out of *Live now*, from its long press
there or on the Activity tab, on the iPhone that asks alone: its activity ends off the screen at once and is forgotten, the title and
its download left as they are. For one nothing will end (a title deleted while Quai Home was away).
Its next step (grabbed, imported) starts a new one. Not for a playback or a request, which end on
their own buttons.
_Avoid_: delete (a title's, from the library), dismiss, let go (a fix's)

**Live Activity**. An activity as its iPhone shows it, on the Lock Screen and in the Dynamic
Island, kept up to date by pushes.

**Channel** (`Channels`, `channels`, `input-push-channel`). An APNs broadcast channel one Live
Activity starts on, on one iPhone: Quai Home has the Cloud open it for the start (sent to the
iPhone's push-to-start token), broadcasts the activity's updates and end on it, and has it closed
once the Live Activity is over (its end off the screen, or swiped away), or after 12 hours whatever
happened. A Live Activity that started always gets its end: nothing comes back from the iPhone
first. APNs keeps at most 10,000 per app, for every home a Cloud serves: the Cloud lets a home hold
32 at once, never use another home's, and closes those of a home gone 12 hours (`HomeChannels`, in
memory). Replaced the *activity
token* the app used to report (an older app still sends it; it's left).

**Held push** (`HeldPushes`, `retryHeld`). A Live Activity's update or end that Apple refused with
TooManyRequests (too many pushes to it lately), kept by Quai Home and sent again on the heartbeat
once its wait is over: 30 s, doubled after each refusal up to 5 minutes. A newer update or end that
comes meanwhile takes its place rather than being sent. An update is dropped after the sixth refusal;
an end is kept until Apple takes it, through a restart of Quai Home too, for 12 hours at most. So that
it comes less often, a download's progress is pushed every 2 minutes at most (`progressThrottleMs`),
every 5 minutes once Apple refused a push of its Live Activity, and with a low priority between two
tens of percent.
_Avoid_: retry queue, pending push

**Quiet** (`quiet`, `QuietFilter.swift`). An iPhone on which a Focus with Quai's Focus filter is on
(Sleep, say). A download starts no Live Activity on it; one already on screen goes on to its end.
Other flows are unchanged. The filter tells Quai Home when a Focus starts or ends, and the app tells
it again each time it opens; the journal says each time an iPhone turns quiet on or off
(`quiet.on`, `quiet.off`).

**Pending report** (`PendingReports`, `ReportQueue`). What an iPhone tells Quai Home with no screen
(quiet), kept on the iPhone until Quai Home got it and sent again whenever the
app runs: at launch, each time it opens, at a background refresh.

**Ready notification** (`notifiesReady`). The plain notification "<title> · Ready to watch" for a
download that ended ready on an iPhone with no Live Activity of it to say so: quiet, no
push-to-start token, or Apple refused the start (or forgot its channel). Not sent when it was swiped
away, or the flow is off there.

**Test notification** (`sendTestNotification`). The plain notification an iPhone asks for from the
app's Settings → Alerts, to see the whole way work: Quai Home, Quai Cloud, Apple, the iPhone.
It fails with why (`NoNotificationToken`, `NotificationRefused`) rather than going nowhere.

**Stalled**. An activity whose progress hasn't moved for the flow's time, or whose import is
blocked: drawn grey until it moves again.

**Engine** (`Engine`). The pure rules that turn events into activities: start, move forward, end,
stall, expire.

**Integration** (`Integration`, `packages/domain/src/integrations/`). Everything Quai knows about
one service: its webhook reader, its watches, its actions, its alert sources.

**Hub** (`Hub`). What runs the integrations for one home: it sets the watch list, hands snapshots
and webhooks to their integration and the events to the engine, and beats on `heartbeat`.

**Live bar** (`LiveBar`). The bar above the app's tab bar while something plays or downloads, one
at a time, every **Playback** first; a playback by its title's poster, its player and its viewer. Not over the
Activity tab, which opens on the same ones (iOS 26.0 can't take it away: it stays there too).

## Titles and the stack

**Title**. A movie or a series, as Radarr, Sonarr, Seerr and the media server know it, matched across them
by its TMDB, TVDB or IMDb id.
_Avoid_: media, item (in words people read)

**Library** (`Library`). The titles Radarr and Sonarr hold, with their status (available,
downloading, wanted…), read in the app. Each title's row holds only what its poster, its card, the
sorts and the search read; the library has a `version`, and the app holding that one isn't sent it
again (304).

**Added to library** (`AddedToLibraryTile`, the tile named `recentlyAdded` in an iPhone's preferences). The Home tile of
the titles last added to Radarr or Sonarr, on disk or not: each says where it stands (*Wanted*, *Not out yet*, *Complete*).
_Avoid_: Recently added (for the tile), new

**Downloaded** (tile) (`Downloaded`, `DownloadedTile`, `GET /api/library/downloaded`). The titles whose files arrived in the last 30
days, imported by Radarr or Sonarr, last first: a title once, a series with the episodes that came together (within 12 hours).
A file that replaces one the title had brings nothing new: it doesn't count. The Home tile says what came or when; it isn't
the Trackers tile's *downloads*, nor a title *downloading* now, nor the step event **Downloaded** (event), which comes before
the import: a title is in the tile once *Imported*.
_Avoid_: Recently downloaded, imported, arrived (an *arrived* is a **Disk mark**)

**Small posters** (`LibraryLayout.smallPosters`). One of the Library's three layouts, chosen on each iPhone
from its menu, beside the posters (the one it starts with) and the list of cards: four posters in a row on an
iPhone held upright, more on a wider page, with nothing written under them. What a poster says over its image
stays: where the title stands and the *poster facts*.
_Avoid_: compact, thumbnails, poster wall

**Poster facts** (`PosterFacts`). What each iPhone chooses to read over the Library's posters, small or not, from its
menu, none until it chooses: the title's *rating*, its size on disk, its file's quality (a movie's, its
resolution alone: "1080p") and its episodes (a series', on disk out of those expected). A title without one
shows nothing in its place. Where it stands (wanted, downloading) isn't one: it always shows.
_Avoid_: badges, overlays, poster info

**Rating**. What a title is worth, out of 10, none while nobody voted. Over the Library's posters, as
Radarr and Sonarr list it: TMDB's average for a movie; for a series, Sonarr's only one, which can differ from
its *Title info*'s. Everywhere else TMDB's average, from Seerr.
_Avoid_: score, note

**Title page**. What the app shows of one title of the *Library*, opened from its poster or its
card: where it stands; what it is about (its row in the *Library* doesn't carry it); a movie's file (its name, its quality, its video, the audio and subtitle languages read
off it); a series' next episode and its seasons, each with what it has on disk and its episodes (each
on disk, with its file's name, quality, size and languages, or missing, not monitored or to air; a season
Sonarr doesn't monitor with nothing on disk says *Not monitored*, in Sonarr's word); and the
*title's torrents*. In a home with Bazarr its subtitles are the *title's subtitles*; without it, only
those inside its files. What it misses is looked for there, by *Search now* or an *interactive
search*, which can also replace a file it has. *Delete* is offered there, for the title and for each season that can go alone; *Monitor*,
as a switch for the title itself, for each season and for each episode; *Edit*, as rows among its facts. Under it, the title's *Title info*.
_Avoid_: detail (in words people read)

**Title's subtitles** (`TitleSubtitles`, `GET /api/library/:id/subtitles`). The languages a movie's
file, or each episode a season has on disk, has subtitles in: inside the file, as Radarr or Sonarr
read it, or beside it, as Bazarr keeps them; those for the hearing impaired are said so, on Bazarr's
word alone. Forced subtitles alone (only for what is said in another
language than the film's) don't make a language of them. Read in a home with Bazarr, after the rest of
the *Title page*: Bazarr not answering is said there, and the page keeps those inside the files. An app
from before reads the services' names strictly: Quai names Bazarr only to an app that says it reads it
(`AppReads`).
_Avoid_: captions, subs

**Missing subtitles** (`MissingSubtitles`). The subtitles Bazarr looks for and hasn't found, for a file
on disk: by its own languages profiles, Quai has no language to set. Each language (and kind: forced,
hearing impaired) once, with the season's episodes that miss it. Not a *fix*: Bazarr keeps looking
on its own.
_Avoid_: wanted subtitles (Bazarr's word; *wanted* is a title's)

**Search subtitles** (`searchSubtitles`). Bazarr looking at once, at its providers, for a movie's or one
season's *missing subtitles*, and saving what it finds beside the files. It takes the search and looks
on its own: what it found shows when the page is read again. Offered on the *Title page*; journaled.
_Avoid_: download subtitles, Search now (Radarr's and Sonarr's)

**Title info** (`TitleInfo`, `GET /api/titles/:kind/:tmdbId`). What Seerr (TMDB) says of a title, in
the library or not: its rating (TMDB's average out of 10), trailer (on YouTube: TMDB's
trailer, else its teaser), cast and crew, studios, the
services it streams on by subscription in the iPhone's region (JustWatch's data, through TMDB), and
TMDB's recommendations with where each stands in Seerr. Read from Seerr when the page opens, never
kept. Shown, in a home with Seerr, on the *Title page* and on the *Title preview*; the trailer is
also in a title's long press in the *Library*.
_Avoid_: metadata, details

**Collection** (`MovieCollection`, `GET /api/collections/:id`). The movies TMDB groups as one story (Dune, Dune:
Part Two), as Seerr lists them, in the order they came out, those with no date yet last. In a home with Seerr,
a movie's *Title page* and *Title preview* show the one it is part of: how many of its movies the *Library* has, and
the missing ones to *add*, or to request, together. There its name opens the collection, a poster its movie. A movie
not out yet is missing too; a collection of one movie isn't shown. The *Collections* tile (`CollectionsTile`, `GET
/api/collections`), added from the **Tile gallery**, under Seerr, shows those with a movie neither in the library nor
requested: Radarr says which ones the library's movies are
part of, Seerr each one's movies. Each with a segment a movie, green for those the library has, and one missing movie:
the last one out (*New* for 30 days), else the next to come. The collection whose missing movie came out last is first. Never Maintainerr's collection nor Spotarr's Jellyfin Collection, always said with the service's name.
_Avoid_: saga, franchise, box set

**Search** (`searchTitles`). Radarr and Sonarr looking up titles by name, had or not: each in its
own order, a movie and a series in turn. Seerr has no part in it: in a home with Seerr, it only says
which of them were already requested. The Search *tab* shows the **Seerr lists** before a search, while
nothing is typed: they are not results of it.
_Avoid_: discover, lookup (Radarr's and Sonarr's word for it)

**Title preview**. What the app shows of a title the *Library* doesn't have, from what Radarr or
Sonarr say of it, to *add* or request it: what a *Search*, a recommendation, a *Person page* or a
*Title link* opens. Its *Title info* comes under it in a home with Seerr.
_Avoid_: Seerr's page, details

**Title link** (`quai://movie/<TMDB id>`, `quai://series/<TVDB id>`). A link another app or a
shortcut opens Quai with, naming one title by the id Radarr or Sonarr knows it by: its *Title page*
if the *Library* has it, its *Title preview* if not. It adds nothing by itself. A title not found, or
a home offline, opens the *Search*, empty; an iPhone not paired drops the link. An app that only
knows a name opens the *Search* on it (`quai://search?query=`). No link names a season or an episode.
_Avoid_: deep link, shortcut, universal link

**Person page** (`Person`, `GET /api/people/:id`). Someone of a title's cast or crew, opened from
their face: who they are, and their filmography, each title once with every part they had, the latest
first, those with no date yet (often without a poster) last. Appearing as oneself (a talk show) isn't a part. A poster opens that
title's *Title page* when the library has it, else its *Title preview*.
_Avoid_: actor page, cast page

**For you** (`Suggestions`, `GET /api/suggestions`). Ideas of titles to add, from the library: TMDB's
recommendations (through Seerr) for the 15 titles the home watched last on its media servers (anyone, movies and
series) and, after them, added last to Radarr and Sonarr, each idea once with the titles that recommend
it (its *because*, and *watched* for those watched, which weigh double), most recommended first, then
the best rated. Only titles free to request: none the library has, Seerr was asked for, or anyone
played on a media server. A worked-out list, worked out when read and kept an hour, or until a title is added or deleted, the 100 best
kept; the iPhone lists them all, the best first: its tile shows the best four, the screen it opens
every one. A pull works them out again. The screen's filters keep the ideas of a kind, of a genre
(TMDB's, as Seerr names it for movies or for series; an idea's `genres`), rated 7 or 8 and more, or
from a title watched: every idea that passes is listed, on this iPhone, until the screen closes.
*Already seen*
and *Not interested* hide an idea for good, for the whole home (*Seen* and *Skip* under a swipe's buttons, round over a short word). A Home tile and its screen: the tile is added from the **Tile gallery**, under Seerr, since the **Seerr lists** took its place on the Home. Not one of the Seerr lists, and not on the Search tab.
_Avoid_: recommendations (TMDB's, for one title: its *Title info*'s), suggestions (in words people read),
discover

**Seerr list** (`SeerrList`, `GET /api/seerr-lists`). A list of titles Seerr's own Discover page has, as Seerr
lists it: its five fixed ones (*Trending*, *Popular movies*, *Upcoming movies*, *Popular series*, *Upcoming
series*) and every one the admin made there (by keyword, genre, studio, network, search or streaming service,
under the name they gave it). Only the ones enabled in Seerr, in Seerr's order; its rows that list no title
(**Genres**, **Studios**, **Networks**) or that Quai has of its own (recently added, recent requests, a watchlist) are not
Seerr lists. Not worked out by Quai: Quai Home reads a list in Seerr when an iPhone shows it and keeps it an hour
(a pull reads it anew), and keeps the last one read while Seerr is silent; a list never read is left out, with no
message. Each title says where it stands (*In library*, *Requested*), from the **Library** and the requests
waiting. On the Home, a tile for each (**Home tiles**), which shows only the titles free to request among its
first 20 and stays out when none is; opened, the list shows every title, up to 100, movies or series alone when
it has both. On the Search tab, before a search, a row of posters scrolling sideways for each, every title with
where it stands: the button beside the microphone shows or hides them, its long press checks the ones shown, both
kept in the iPhone's preferences (`seerrListsOnSearch`; shown, every one, until it chooses, a new list too).
A list's screen sorts and filters its titles from its header, and so does a genre's, a studio's or a network's: by rating (from 100
votes), release date or title in place of Seerr's order; one genre, the titles rated 7 or 8 and more, those not in
library. Seerr does it over TMDB's whole catalogue, so 100 other titles may come; in *Trending* and an admin's search,
which Seerr only lists, for A to Z and for the upcoming ones by date, Quai Home does it over the 100 titles listed. Nothing of it is kept: a list opens
in Seerr's order.
Nothing is done to a title there but opening it. Any iPhone sees them, with a requester or not. Only in a home
with Seerr.
_Avoid_: discover (Seerr's page), slider (Seerr's word), row, category, recommendations, ideas (those are **For you**'s)

**Genre** (`SeerrGenre`). One of TMDB's (Action, Drama), as Seerr names it: movies and series each have their own.
On the Search tab, before a search, the *Movie genres* then the *Series genres* of Seerr's Discover page
(`GET /api/seerr-genres/shown`) are two rows at the very top, over the **Studios**: a symbol of its own color and its
name, scrolling sideways, each row only while it is enabled in Seerr. The same button shows or hides them, and its long
press checks each one (`movieGenres`, `seriesGenres` in `seerrListsOnSearch`). A genre opens its titles, as a Seerr
list's screen does, sorted and filtered the same but by genre. Not Seerr lists: no Home tile.
_Avoid_: category, tag

**Studio** / **Network** (`SeerrLogo`). Who made a movie (A24, Pixar) and who airs a series (HBO, Netflix), as TMDB
and Sonarr say it. On the Search tab, before a search, the *Studios* then the *Networks* of Seerr's Discover page are
two rows of logos, over the **Seerr lists**, each only while it is enabled in Seerr; the same button shows or hides
them, and its long press checks each one (`studios`, `networks` in `seerrListsOnSearch`). A logo opens its titles, as
a Seerr list's screen does: a studio's movies, a network's series, up to 100, each with where it stands. Which ones
there are is written in Seerr's web page, not in its API, so Quai has the same ones written down
(`integrations/seerrLogos.ts`). Not Seerr lists: no Home tile. The demo home has none, its titles being made up.
_Avoid_: company, channel, streaming service (*Where to watch*'s)

**Idea source** (`IdeaSource`, an idea's `sources`). A title For you's ideas come from: one the home
watched last or added last, named as the library names it. **Set aside** (`setAside`,
`POST /api/suggestions/sources/:id/set-aside`): no idea comes from it any more, for the whole home, the
next title watched or added taking its place, until it is brought back (`bring-back`). Long-press an idea
for its sources; the titles set aside are under the ideas. Kept on Quai Home (`suggestions/set-aside/`).
_Avoid_: muted, blocked, excluded (for a source), seed

**Search now**. Radarr or Sonarr looking on the indexers, at once, for what a title, one season or
one episode misses, and grabbing what it finds as it would on its own: a movie monitored, out and without its
file; a series' monitored aired episodes without theirs, by episode (a season or series search would
look for upgrades too). Never for a file already on disk. Offered on the *Title page*; journaled.
To pick the release oneself: an *interactive search*.
_Avoid_: re-download, refresh, automatic search

**Interactive search** (`searchReleases`). Listing the *releases* the indexers have now for what a movie,
a season or one episode misses, to pick the one to grab; Radarr's and Sonarr's word. Offered on the
*Title page* wherever *Search now* is (and on each missing episode, never for a whole series), for any
movie without its file, one Radarr doesn't see out yet too (its `isAvailable` is a guess from TMDB's
dates, the indexers say what there is), beside *Monitor* for a movie Radarr doesn't monitor (its grab leaves
the movie not monitored: Radarr does nothing else), and by a *no source* fix. A release Radarr or Sonarr rejects is listed too, and asks before it is
grabbed; so does any release while what it is for already downloads. *Best first*, as Radarr or Sonarr
ranks them with the rejected last, or sorted by score, quality, seeders, size or age. A *pack left out*
isn't listed, only counted.
Run too for a movie or an episode that has its file, monitored or not, from the same place
(never for a whole season): the release picked **replaces** the file once Radarr or Sonarr imports it, so
every one asks before it is grabbed, and nothing is grabbed over a file unasked. One Radarr or Sonarr then
won't import is an *import blocked* fix. For an episode whose file holds others, only the releases that bring
them all are listed.
_Avoid_: search releases, manual search

**Pack left out** (`packsLeftOut`). A release an *interactive search* found that brings an episode
searched for along with one that isn't missing: already on disk, whose file grabbing it could replace,
or one Sonarr won't download on its own (not monitored).

**Disk readings**. Each media disk's free space, read every hour and kept for good, so a cleanup
can be told from a grab. Shown in the app's **Storage** screen, opened from the Home's storage tile.
_Avoid_: disk history (history is the *arr's)

**Media disk**. A disk that holds a Radarr or Sonarr root folder. Two mounts of the same size and
free space are one disk. When a service misses a folder's mount, the other service's more
specific mount can identify its disk if the path and free space agree. What Fills It uses the
combined space of the media disks (`mediaDiskSpace`). The disk low alert and the disk readings
are per media disk. Disks holding the same kinds of titles show their mount paths to tell them apart.

**Disk mark**. Something that happened, placed on the disk readings so a rise or a drop can be read:
a *gone* (what Upcoming showed as going, done, a title *Free up space* removed, or one someone
*deleted*), or an *arrived*
(a title's files imported, one mark per title, media disk and day). When the disk is unknown,
a mark stays on every disk holding that kind of title. Only what a service said it did; a change no mark explains stays unexplained.

**Copy**. One path the disk has for a file of a title: the library's (Radarr's or Sonarr's import)
or a torrent's (the one grabbed, each cross-seed). Radarr and Sonarr import by hardlink, so every
copy is the very same file and takes its room once; the room comes back when the last copy goes.
*Copies*: what Quai Home's disk says of the files the torrents seed, each with its torrents' copies
and those that are no torrent's. Told by the disk, never by names or sizes; a file Quai Home can't
see has no copies counted. Free up space and *space back* both read them.
_Avoid_: holder, link (that's the home link), hardlink (outside explaining a copy)

**Title's torrents**. The finished torrents seeding the files a title has in the library now: the
ones those files were imported from, as Radarr or Sonarr remembers it, and their cross-seeds; and,
when Quai Home sees the library's own files, every torrent that shares them, the one imported from
gone or not. Shown
in a section of the *Title page*, each with its ratio, its *seed time* and the seasons it holds; none
is said when Quai found none and every download client answered. One Quai can't surely
tie to the title isn't shown. One whose file was replaced since isn't among them.
_Avoid_: linked torrents, associated torrents

**Seeding only**. A finished torrent, with its cross-seeds, whose files no title in Radarr or Sonarr
holds any more: it only seeds, and its room comes back once it goes. Told by the *copies*: a file
the library holds has a copy no torrent has. A torrent is seeding only when every copy of every one
of its files is a torrent's, none of them is still in a queue, and all finished a day ago. Its cross-seeds are the torrents
linked to the same files. A file Quai Home can't see (the downloads not mounted) is never listed.
_Avoid_: orphan, unlinked (that's Cleanuparr's word for its own check), dead torrent

**Free up space**. The sheet that lists what is *seeding only*, largest first, to remove some in one
go: their torrents leave the download client with their files. Opened from Storage (a row there while anything
only seeds, whatever the free space), from the Home's large Storage tile, whichever its view (a line under it, the same while) and from a Disk low alert. Quai Home works it out when it is read and keeps it 15 minutes (its
*check*, whose time the sheet shows); a pull, and a removal, work it out again. A
worked-out list: Radarr or Sonarr not answering keeps the titles of the check before, with since when
(none right after a removal); without a download client, nothing is listed. A torrent two **instances** have leaves
both; the space is promised only when each instance answered. One whose *files are on another server* is left out.
A tool, not a fix: nothing notifies.
_Avoid_: make room, cleanup (Cleanuparr's), reclaim

**Seed time** (`seedingSeconds`). How long a torrent has seeded, as its download client counts it
(qBittorrent's `seeding_time`, Transmission's `secondsSeeding`, Deluge's `seeding_time`): its pauses left out, not since it finished.
rTorrent counts none: the time since the torrent finished is taken, as Cleanuparr takes it. *Free up space* shows each torrent's
and, beside a title's size, the shortest of its torrents': the one a tracker may still count on
(often a cross-seed added since), not the original's.
_Avoid_: seeding time, age, uptime

**Add** (`AddTitle`, `POST /api/library`). A title found by the *Search* put straight into Radarr or
Sonarr, with the profile, folder and tags of the title last added there (each can be changed when
adding, as a new series' *series type*), by an iPhone with no *Requester*; Seerr has no part in it. Two settings
apart, Radarr's and Sonarr's own. **Monitor**, on at first: monitored (a series, the seasons chosen,
its new seasons too when every season is), else not, its *Not monitored* fix let go at once: nothing
downloads on its own until *Monitor* on its *Title page*. **Search**: *Search now* at first (searched
for at once); *Interactive search* (nothing searched, its *interactive search* opening at once, a
movie's or the one season's chosen, and for several seasons its *Title page* with each season's; the
release grabbed leaves a movie not monitored as it is); or *None* (nothing searched: monitored,
Radarr or Sonarr takes it when a release comes by). Searched by anything but *Search now*, a movie's
**Download** starts with the release grabbed, not in "Searching". Not monitored, no *Search now*
(neither Radarr nor Sonarr searches what it doesn't monitor), and for a series no *Interactive
search* either (Sonarr's is for the seasons it monitors): *None* alone. A series' sheet asks
first which: *Seasons* (the ones chosen, with the two settings) or, beside them, its
*next seasons* (monitored, only the episodes yet to air,
and every season that comes; what aired stays as it is). A title Radarr or Sonarr already has gets
its seasons chosen, or its next seasons, monitored instead. Seerr's requests can do none of this,
nor name a season TMDB doesn't list yet.
_Avoid_: import, track, watchlist

**Edit** (`EditTitle`, `EditChoices`, `PUT /api/library/:id/edit`). Changing, from its *Title page*,
what Radarr or Sonarr holds a movie or a whole series with, in their words: its **quality profile**,
its **folder** (the root folder it is in), its **tags** and, a series, its *series type*. Each is a
row among the page's facts, picked from the service's own and written at once, only what differs. A
new folder moves the title's files there, so it is confirmed first; the tags sent are all the title
keeps. Nothing is searched. Never a season's or an episode's.
_Avoid_: settings (that's *Service settings*, or an add's two), update, modify

**Series type** (`SeriesType`). How Sonarr numbers and searches a series' episodes, in its words:
*Standard* (by season and episode), *Daily* (by date) or *Anime* (by absolute number). Chosen when a
series is added (*Standard* at first), changed by *Edit*.
_Avoid_: kind (that's a movie or a series), category

**Next seasons** (`nextSeasons`). The *Add* that follows a series from now on: what aired stays as
it is (seen elsewhere, say), and each new season downloads as it airs. Also what *Delete* can leave a
series that isn't over for: its files go, the series stays in Sonarr. And a switch on a series'
*Title page*, under its *Monitor* (`setNextSeasons`): whether Sonarr monitors each season announced
later; the series and the seasons it has stay as they are, nothing is searched.
_Avoid_: future seasons, new seasons

**Request** (`MediaRequest`). A Seerr request for a title. The Requests flow and screen follow the
ones *pending*: waiting for an approval. One Seerr approved on its own never waits and isn't shown.
The screen's are a worked-out list, worked out when read and kept 2 minutes. One approved on the screen stays under them, *Approved*,
until the screen is left: **Open** goes to its *Title page* (*Search now* and *Interactive search* are there),
once Seerr has sent the title to Radarr or Sonarr.

**Download**. A release grabbed for a title, in the download client and in Radarr's or Sonarr's
queue until it is imported. Its download id is the torrent's hash (or the Usenet job's id).
_Avoid_: torrent (when it isn't the download client's side), queue item

**Release**. What an indexer offers for a title, to grab: one torrent or NZB with its quality,
size, seeders and *score*. An *interactive search* lists them, and each opens on a page of its own: its leechers,
custom formats, *release group* (*internal* when it is the tracker's own) and *edition* (Radarr's word: "Director's
Cut") too, and a link to its page on the indexer's site, from which Quai Home takes out the account's key. One may be
**freeleech**, all of it or a share.
_Avoid_: result, torrent. Not a release day.

**Score** (`customFormatScore`). What the custom formats a *release* matches add up to in Radarr's or
Sonarr's quality profile: the higher, the sooner they pick it; it can be negative.
_Avoid_: rating (a title's), rank

**Tracker** (`TrackerAdapter`, `packages/domain/src/trackers`). A private site the home has an account on: a Prowlarr indexer searches it, the
torrents grabbed from it announce to it, and it keeps the account's ratio. Not every indexer is a
tracker: a public one has no account.
_Avoid_: indexer (the entry in Prowlarr, Radarr or Sonarr that searches it), tracker account

**Indexer state** (`IndexerState`). Whether Prowlarr uses an indexer, as it says itself: *works*
(enabled, and not left out: not a live test of the site), *failing* (left out after failures, since
when and until when) or *disabled* (in Prowlarr). Every indexer has one, a **Tracker**'s included; none
is shown while Prowlarr doesn't answer.
_Avoid_: status, online, down

**Other indexers** (`otherIndexers`). Prowlarr's indexers whose ratio Quai doesn't show: the public
ones, which have no account, Usenet's, and the private ones without a key in the console or that Quai
can't read yet. Listed with their state after the ratios, on the Trackers screen and its tile; a
private one with **Tracker downloads** over the period is a line of its own there.
_Avoid_: public trackers

**Freeleech**. A **Tracker** not counting, for now, what the account downloads, whether the whole
site is freeleech or the account alone. Said by the trackers that tell it. A *release* is freeleech too
(`freeleechPercent`) when its tracker doesn't count it, or counts only a part: "Freeleech 50%".
_Avoid_: free leech, FL

**Ratio readings**. Each **Tracker**'s ratio, with its upload and download when it gives them, read
every hour and kept for good, its bonus points with it. Shown in the app's **Trackers** screen, opened
from the Home's trackers tile.
_Avoid_: ratio history (history is the *arr's)

**Bonus points** (`bonusPoints`). What a **Tracker** gives the account for seeding, to spend on the
site (upload credit, freeleech): V3X's bonus points, a UNIT3D site's seed bonus, C411's zen. Earned
every hour for each torrent seeded, whether or not anyone downloads it. Read with the ratio when the
tracker gives them, with what they earn an hour when it says (V3X) and how many torrents it counts
seeded. Over a period, *earned* is the sum of their rises from one reading to the next, *spent* the
sum of their drops of a point or more (under one is the tracker's rounding): a spend doesn't hide
what was earned. On the Trackers screen, Bonus points is the third measure, after Downloads and
Ratio, once a tracker gives them; on a tracker's card, its figure and its change sit next to the
ratio's, the one picked drawing the chart.
_Avoid_: BON, seed bonus, zen, points alone (a tracker's XP and levels are points too)

**Tracker downloads** (`downloads`). The finished torrents a **Tracker** gave over a period, read from
the download clients (any of them: each says what a torrent took and sent): those announcing to its
site, the public ones left out. A torrent removed from its client is no longer one. The Trackers
screen's first measure, the tile's when it shows Downloads; a tracker's page marks each one under its
ratio's curve.
_Avoid_: grabs (the *arr's history), snatches

**Standing** (`DownloadStanding`). Where one of the **Tracker downloads** stands with the tracker, by its
own ratio (what it sent over what it took): *paid back* (`paidBack`, 1 or more), *owing* (`owing`, under 1),
or *free* (it took almost nothing from peers: a cross-seed, files already on the disk). A freeleech the client can't tell is counted as taken.
_Avoid_: health, good/bad, 1 or more, below 1

**Owed** (`owedBytes`). What an *owing* download still has to send to reach a ratio of 1; a tracker's is
the sum of its downloads'.
_Avoid_: debt, to upload, missing upload

**Ratio effect** (`ratioEffect`). What one download did to its tracker's ratio when it was taken: the
ratio then, times what it took, over what the tracker had counted down with it, a drop. Needs the
tracker's own count of what it downloaded; none for a free one. A tracker's page lists its downloads
the costliest first ("−0.06 ratio").
_Avoid_: impact, ratio cost

**Release day**. The day a title comes out: an episode airing, a movie out digitally or on disc (a
cinema release doesn't count). What Today's releases and Upcoming's *coming* rows are made of.
_Avoid_: "release" alone, airing, calendar entry

**Today's releases** (`TodaysReleases`, `todaysReleasesAt`). The notification of what the home's day
has as release days, here already or not: once a day, at the time (home time) each iPhone chose in
Settings → Upcoming, *Notify me when*. Off until turned on; nothing out, no notification.
_Avoid_: daily digest, today's calendar, a flow (it was one)

**Home time**. The time zone a home's day follows: the one the most recently seen iPhone reports,
else Quai Home's `QUAI_TZ`, else UTC.

## Spotted

**Spotarr**. The service that finds the movie or the series behind a link: a reel, a TikTok, a YouTube video, an
article. Optional, like Maintainerr. For Quai it only identifies: its Rules, its Additions and its Jellyfin
Collection aren't Quai's, and Quai never asks it to add a title.
_Avoid_: identifier, AI (in words people read)

**Share**. A link sent to Spotarr, and what follows from it: its **Identification**, its **Candidates**, its
**Clues**. Spotarr's own word. A home's Shares are Spotarr's whole history, the same for every iPhone.
_Avoid_: link (that is what a Share was made from), post, submission; not **Share report**, which sends a file

**Identification**. Spotarr's work on a **Share**. A Share has one; a retry starts it again, with a **Hint** and an
effort (low, medium, high) if given. Its states are Spotarr's: queued, processing, ready, no match, failed. The app
says *Identifying* for the first two, *Nothing spotted* for the last two.
_Avoid_: recognition, detection, analysis, scan

**Candidate**. A title an **Identification** proposes, with how sure Spotarr is of it. A Share has none, one or
several, the most likely first. Spotarr's own word, for a Share's page; in a list, Quai says **spotted** title.
_Avoid_: match, result, guess; not the *candidates* Reclaimerr deletes

**Clues**. What Spotarr read in a link, shown on its Share's page: the caption, the author, the subtitles; then
its reasoning.
_Avoid_: evidence, metadata, context

**Hint**. The sentence someone gives with a retry, to help the **Identification**: "the Korean show".
_Avoid_: prompt, note, comment

**Spotted** (`SpottedView`, `SpottedTile`). The screen, the Home tile and the notification of what Spotarr found. The tile
shows the four titles spotted last (small, the last one) and opens the screen; its *Latest* view shows the last one in full (what it is, where its link comes from, when) over the four before it; no tile in a home without Spotarr; with
it, the tile is there even before anything is spotted, as the way to Spotted and its Link. Quai reads Spotarr only when the Home or Spotted is shown, and during an **Identification**. A *spotted* title is a
**Candidate** as Quai shows it: once, whatever the number of Shares that found it, with the latest of them. It is
*In library* or it is not, and nothing else: not "Requested", not a download's progress, not "To add". Quai works
that out from its own **Library**, as for a **Search** result; Spotarr's own library state isn't read. A spotted
title is added with Quai's own **Add** or **Request**, as the iPhone's *Add or request* says.
The notification says how an Identification ended, "2 titles spotted" or "Nothing spotted", to the
iPhone that shared the link through Quai and no other, unless it still **Follows** the Share and
read the result itself; its tap opens the Share's page. Quai Home **Watches** such a Share
(`WatchedShares`) every 3 seconds while its Identification runs, 6 minutes at most, and remembers
which iPhone shared only until it ended. A Share sent another way (Spotarr's Shortcut, its site)
is neither watched nor notified.
_Avoid_: identified, found, discovered, suggestions (those are **For you**'s), watchlist

**Share sheet** (`QuaiShareSheet`). Quai in iOS's share sheet: what another app hands to Quai, and the sheet Quai
shows over that app. Today it takes one thing, a link, which goes to Spotarr as a **Share**: the sheet shows the link
and *Identifying* in a card, then the spotted titles, each *In library* or with **Add** (or **Request**), which opens the title in
Quai (its **Title link**) where it is added; *Done* closes it, *Open in Quai* opens the Share's page (its **Share
link**). Another kind of thing shared, for another feature, is a case of `Received` and of `ShareSheetFeature`.
_Avoid_: share extension (in words people read), action

**Share link** (`quai://share/<id>`). A link that names one **Share**, which Quai opens on its page, as a tapped
Spotted notification does. Made by the **Share sheet**'s *Open in Quai*; an iPhone not paired drops it.
_Avoid_: deep link; not the link a Share was made from

## What can go wrong

**Journal** (`Journal`, `packages/api/src/Journal.ts`). What Quai did, one plain line per thing:
a webhook and what it meant, an activity's steps and the iPhones it reached, Apple's refusals, a
service that stopped answering and came back, Quai Home linked or gone, a button pressed and how it
went. Never a token or a key. The domain keeps the last 200 lines in memory for the console's live
view and hands them to Quai Home's own journal in batches; Quai Home keeps 7 days, at most 5000
lines, in `/data/journal/` (one JSON line per entry, one file per UTC day), with its own lines
(webhooks in, services it can't reach). The console reads pages back from there.
_Avoid_: log, history (that is the *arr's)

**Headline** and **subline** (`JournalEntry.headline`, `.subline`). A journal line as the app shows it, on
two short lines Quai Home writes, read at a glance: what it is about ("Stick · S02E09", "Reports a
problem"), then what happened in a few words ("Imported", "Seed cleanup"; for an alert, its reason). The
service, named under them, isn't said again, and everything else is metadata. The console, and the app with a
Quai Home that writes none, show the whole sentence.
_Avoid_: title (a movie or a series), summary

**Metadata** (`JournalEntry.metadata`). What a journal entry's headline and subline leave out, as labelled
values, in order: a grab's indexer ("C411 (Prowlarr)"), release and quality, a removal's reason, a seed
cleanup's ratio and space back. The app shows it on a tap, the console as tags when the sentence doesn't say
it already, and a search looks in its values too.
_Avoid_: details, facts

**Alert** (`Alerts`, `packages/api/src/Alerts.ts`, `packages/domain/src/alerts/`). Something wrong that
may last: a service that stopped answering (*service down*), the media disk under a share of free
space (*disk low*), a problem Radarr, Sonarr or Prowlarr report on their System > Status page (*arr
health*), the download client that peers can't reach (*not connectable*), the VPN not running (*VPN
down*), Radarr or Sonarr that Quai Home set no webhook in (*no webhook*). Not a Live Activity: one notification when it starts, one when it's
over. What is an alert is the home's (Settings → Alerts → This home): which kinds Quai watches and
their thresholds, the same on every iPhone. Each iPhone only chooses which kinds notify it (This
iPhone · Notify me when); an alert not notified still shows on its Home.
_Avoid_: incident, warning

**Not connectable** (`notConnectable`). A download client (each its own alert)
answering Quai but out of reach of the other peers, for the home's minutes (15 by default): it
hardly seeds, so the trackers' ratios and bonus points stop growing. Each client says it its own
way, read by its integration: Transmission's port test, every 5 minutes (Transmission has its port
tried from outside), *port closed*; qBittorrent's transfer info, every minute, *firewalled* (the port
forwarded to it is closed) or *disconnected*;
Deluge's session, every minute, *no incoming connection* (no peer came in since it started).
rTorrent doesn't say: no alert for it.
A client that doesn't answer is *service down*, not this: the alert then ends without a word.
In a home with a **VPN**, the alert of a client that says the port it listens on (qBittorrent) adds
what the forwarded port tells (`forwardedPortNote`): Gluetun forwards none, or another than the one
the client listens on; the same port says nothing.
_Avoid_: firewalled or port closed alone (that is what a client says), unreachable

**VPN down** (`vpnDown`). Gluetun answering Quai while its **VPN** doesn't run, for the home's
minutes (5 by default): what goes out through it neither downloads nor seeds. Read every minute
from Gluetun's VPN status, its address and its forwarded port; anything but *running* is down, said in
Gluetun's word, and running with neither an address nor a forwarded port is down too (*no way out*). Gluetun not
answering is *service down*, not this: the alert then ends without a word.
_Avoid_: VPN disconnected, tunnel down, Gluetun down (that is its service down)

**Restart the VPN** (`restartVpn`, `AlertAction`). A VPN down alert's button: Gluetun stops its VPN,
then starts it again, each once the one before is done. Running again, the alert ends at the next
read. Refused when the role of Quai's key doesn't allow `PUT /v1/vpn/status`: Gluetun's reason.
_Avoid_: reconnect, reset

**Restart** (`Restart`, `packages/domain/src/services/Restart.ts`). Docker restarting a service's **container**, asked
from a service's row on the Services screen or from its service down alert, and confirmed each time. Offered for every
service whose container Quai Home found, answering or not; never for Gluetun's (the download client behind it would lose
its network, and *Restart the VPN* is there), nor for Quai's own. Only from an iPhone that signs its requests, as
**Delete**. The row is *restarting* from the ask until the service answers again once Docker is done, 2 minutes at most;
still silent then, it is not answering as before. Refused by Docker: its reason. Each one is a line of the journal,
naming the iPhone. The demo home says it done after a few seconds, and restarts nothing.
_Avoid_: reboot (that is the machine), reload, relaunch

**No webhook** (`noWebhook`, `packages/domain/src/integrations/noWebhook.ts`). Radarr or Sonarr (each its
own alert) with no webhook to Quai Home, as Quai Home says when it sets them up, at its start and when
the service's address or key changes: `QUAI_INTERNAL_URL` isn't set, or the service refused the
webhook, in its words (it posts a test to the address before saving it). An alert at once, with no
threshold; over when Quai Home sets the webhook up. A service that didn't answer says nothing of its
webhook: that is its *service down*. Not Seerr's, whose requests are polled all the same. While it
lasts, the service's *history* is read in its place (`arrHistory.ts`), every minute while a flow
follows downloads: a grab or an import found there is the event the webhook would have sent, up to
that minute late, and without what the history doesn't say (a title added, so no Searching step; one
deleted; an import that waits for someone; a disk mark).
_Avoid_: webhook missing, not set up, unreachable (Quai Home reaches the service: it is the service that doesn't reach Quai Home)

**Indexer alert** (`indexerAlerts`, `packages/domain/src/integrations/indexerAlert.ts`). An *arr health
alert about one indexer Prowlarr leaves out after failures (`arrHealth:indexers:prowlarr-<id>`),
named as Prowlarr names it: Prowlarr's own indexer checks become one alert per indexer. Only
Prowlarr says which one (its `/indexerstatus`); Radarr 7 and Sonarr 4 don't, so their indexer
checks stay their own alerts, as they word them. It lasts while Prowlarr leaves it out.

**Test again** (`testAgain`, `AlertAction`). An alert's button, on an *arr health alert about
providers failing (indexers, indexer proxies, download clients): the *arr tests every provider of
that kind (`testall`); on an indexer alert, each *arr reached, Prowlarr first. One that passes
is no longer failing, and the alert ends at the next read. Prowlarr's proxies keep no failure: its
health check tests them live, on its own timer, so once they pass Prowlarr runs it now
(`CheckHealth`), and Quai reads its health once that's done, or after a minute at most. Any other
*arr health alert (a download client it can't talk to, a folder missing) offers it too: the *arr only
checks those again on its own timer (hours), so it runs its health check now, read the same way. Also on a
*failing* indexer of the Trackers screen: every indexer is tested, and the answer is about that one.

**To fix** (`Fixes`). The app's list of what needs a decision from someone, from fixed rules: a
worked-out list, worked out every 2 minutes. Nothing is kept for good but what the user hid, and which
kinds the home watches (`FixSettings`, Settings → To fix → This home): a kind not watched isn't on
the list, and notifies no iPhone.

**Fix notified** (`FixNotices`, `fixes` in an iPhone's preferences). A fix that enters the To fix list,
told once to each iPhone that wants its kind (Settings → To fix), but the one whose pull found it (a Widget's reading, which shows how many alone, isn't one): by default a planned deletion (when it's planned and
on its last day), an import blocked, a stuck removal, a low ratio and a ratio back. Tapping it opens To fix. Not an alert:
nothing is broken, someone has a decision to make.

**Fix** (`Fix`, `FixKind`). One entry on the To fix list: *import blocked*, *no source*, *not
monitored*, *planned deletion*, *stuck removal*, *low ratio*, *ratio back*. Its buttons are its actions (`FixAction`).
_Avoid_: problem, issue

**Import blocked**. A download Radarr or Sonarr won't import without someone: a manual
interaction, or a pending import with a warning.

**No source**. A monitored title out for 2 hours, with no file, nothing in the queue and no grab.
For 30 days: a title still without a release after them isn't a fix any more, it is only *wanted*
(an episode leaves its season's fix, the others staying).

**Not monitored** (`notMonitored`). What nothing will ever download: a movie Radarr doesn't
monitor, with no file and nothing in the queue; a series Sonarr doesn't monitor, with aired
episodes missing (specials aside). A monitored series is followed, even with no season monitored:
it isn't one.

**Low ratio** (`lowRatio`). A **Tracker** whose last ratio is under the home's threshold for it
(Settings → To fix → This home; else the tracker's own warning, else 1), its indexer still enabled
in Prowlarr. A ratio not read last time decides nothing.

**Ratio back** (`ratioBack`). A **Tracker** Quai disabled for a low ratio whose ratio is back over
its threshold by 0.10, so it doesn't come and go. One disabled by hand in Prowlarr never is.

**Disable** (`disable`). Turning a low ratio tracker's indexer off in Prowlarr: Radarr and Sonarr
stop downloading from it. Quai remembers it disabled it.

**Enable** (`enable`). Turning an indexer back on in Prowlarr: a tracker's from a ratio back, any
disabled one at any time from the Trackers screen.

**Monitor** (`setMonitored`). Whether Radarr or Sonarr monitors something, Radarr's and Sonarr's
word: what it monitors, it downloads on its own. A switch, wherever it is, that searches nothing: on
the add sheet (*Add*), and on the *Title page* for the movie or the whole series (among its facts;
a series' seasons left as they are), for one season (with its episodes) and for one episode (each
a bookmark, as in Sonarr: a season's on its heading). A whole title turned off has its *Not monitored* fix let go at once; a
season's and an episode's switches wait while Sonarr doesn't monitor the series, which downloads
nothing of it. To get what is monitored now, *Search now*. The To fix list's *Monitor*, on a *Not
monitored* fix (`monitor`), is the one that also searches: the movie, or the seasons chosen, monitored
and searched for. A Quai Home from before the switches has that same button on the *Title page*
instead.

**Delete** (`delete`). Taking a movie, or a whole series, out of the library with its files, from its
*Title page*, a long press in the *Library* or a not monitored title's fix: from Radarr or Sonarr
first, then from Seerr with everyone's requests. Always confirmed, the confirmation showing the
*title's torrents* and asking whether to leave them seeding or delete them too. It can be added
again. A title with files can be kept in Seerr, with its requests (*Keep in Seerr*, `keepInSeerr`):
Seerr shows it as deleted once its own check sees its files gone, and as available until then. A series that isn't over can stay
in Sonarr for its *next seasons*, and then stays in Seerr too. Not offered while the
title downloads. Its activities end with it, off the screen at once, whatever step they were on; so
do they when the movie or the whole series is deleted in Radarr or Sonarr itself (their webhook).
One season of a series (*Delete season*, on the *Title page* only) goes the same way, the series
staying: its files go, Sonarr stops monitoring it, and Seerr is left as it is. Only the torrents
that hold no other season may go with it: a pack of several keeps seeding. Offered for a season
with a file on disk and no episode Sonarr still has to download as it airs; refused while the
season downloads. *Monitor* brings it back. Never one episode.
_Avoid_: remove (that's *Remove*, a download, or Free up space's torrents), per-episode delete

**Ignore and wait** (`ignoreAndWait`). Hiding a fix until a release is grabbed for it, or for some days.
_Avoid_: snooze

**Let it go** (`letGo`). Letting a planned deletion or a stuck removal happen, or a movie stay not
monitored, and hiding its fix for good. What was let go that *Keep* still applies to (a planned
deletion, a stuck removal) is listed under the To fix list ("2 let go", `Fixes.letGo`), each kept
after all from its menu; not what is ignored for now, nor a title added not monitored.
_Avoid_: dismiss

**Keep**. Stopping a planned deletion (Reclaimerr protects the title, Maintainerr excludes it from
every rule) or a stuck removal (Cleanuparr ignores the download), for good.

## Upcoming

**Upcoming**. What the stack will do on its own, by date, read in the app. It shows two kinds of
things: what is *coming* (the release days of titles without a file) and what is *going* (planned
deletions, stuck removals, seed cleanups). It only shows; acting on one of them happens where it
already can (To fix). Not the queue: what downloads now is an activity.

**Upcoming's view** (`UpcomingShownAs`). How an iPhone shows Upcoming: as a *list* (its rows by
period: today, this week, this month, then month by month) or as a *calendar* (one week at a time,
Monday to Sunday: its strip, what it adds up to, what takes the whole week, then each day's rows;
only this week and the weeks with something). On the strip, a dot per thing in its service's colour,
the one its row's dot has: filled for what is *coming*, an outline for what is *going*. Chosen on the Upcoming screen, and for the Home's
Upcoming tile from its long press: each keeps its own, on the iPhone only (not part of its
preferences), a list until chosen otherwise.
_Avoid_: mode, layout (that is the Library's, and the Home's)

**Planned deletion** (`Planned`, `packages/domain/src/fixes/PlannedDeletion.ts`). Reclaimerr or
Maintainerr removing a title from the library, on its own, at a date it planned: Reclaimerr's
candidates it deletes by itself, the media of Maintainerr's collections that delete, each its
collection's days after it entered it (the earliest: Quai doesn't read when Maintainerr's handler
runs). It is a fix (notified), and an Upcoming row, then *gone* once Reclaimerr did it (what
Maintainerr did isn't said gone yet). Everything Quai reads of these plans and asks for them (Keep) goes through
one interface, `PlannedDeletionService`: adding a service that plans deletions is writing it for that service.
_Avoid_: deletion, scheduled deletion, candidate

**Stuck removal**. Cleanuparr's queue cleaner taking a download that doesn't move out of an *arr
queue once it has enough strikes.
_Avoid_: removal planned, planned removal, strike

**Seed cleanup**. Cleanuparr's download cleaner taking a finished torrent out of the download client once it
has seeded long enough (or reached its ratio), with its files. Its rules are set for one of Cleanuparr's download
clients: with several **instances** in the home, that client is told by its address, the same in Quai and in Cleanuparr; none
with it, no date is said.
_Avoid_: stuck removal (that is the queue cleaner)

**Space back**. When a title's room on the disk really comes back: once its last *copy* is gone,
the library's and every torrent's seeding the same files (cross-seeds too). A planned deletion or a
seed cleanup alone may give nothing back. Upcoming says it on the row of the copy that surely goes
last, by the *copies* when Quai Home sees the downloads, else by what Radarr and Sonarr imported and
the torrents' sizes. Once carried out, a *gone* says it only when sure: a deletion, what the stack
says right then, else what Upcoming last worked out for it; a seed cleanup, what Upcoming last
worked out, or the torrent's size as last listed when its files were the torrents' alone (the disk
last showed it, or Cleanuparr cleaned it in its unlinked category under rules that all delete),
once for the torrents that shared its files, and never while another of them is still in its
client. A gone that gave nothing back says the copies left when Quai is sure of them: the torrents
still seeding its files, or a copy that is no torrent's. *Delete* says it by the copies of the
library's own files when Quai Home sees them, else by those of the torrents they were imported
from. Quai Home keeps what Upcoming last worked
out, so a restart forgets nothing.
_Avoid_: freed space, reclaimed space

**Gone**. What Upcoming showed as *going* that the stack has now done on its own: a planned
deletion Reclaimerr carried out, a stuck removal or a seed cleanup Cleanuparr made. One
notification each, turned on per iPhone and per kind, even for what was let go. Not an alert:
nothing is wrong and nothing lasts.
_Avoid_: deleted, removed, cleanup done


## French words

The French of the app's texts (GLOSSARY: Text) uses these, and says *vous*. Names stay as they are: Quai, Quai Home,
Quai Cloud, every service, TMDB, VPN, and the words Radarr and Sonarr keep in French too (torrent, tracker, ratio,
seed, freeleech, release, pack, tag, strike, webhook).

| English | French |
| --- | --- |
| Home (the tab) / a home / this home | Accueil / une maison / cette maison |
| Library / Activity / Search / Settings | Bibliothèque / Activité / Recherche / Réglages |
| To fix / a fix | À corriger / une correction |
| Upcoming / coming / going | À venir / arrivées / départs |
| For you / an idea / set aside | Pour vous / une idée / mis de côté |
| Seerr list / Trending / Popular / Upcoming (a list) | Liste Seerr / Tendances / Populaires / À venir |
| Genre / Movie genres / Series genres | Genre / Genres de films / Genres de séries |
| Studio / Network | Studio / Chaîne |
| Collection | Collection |
| Popularity / Newest / Release date / Seerr's order (a list's order) | Popularité / Plus récents / Date de sortie / Ordre de Seerr |
| Small / Large / Extra Large (a tile) | Petite / Grande / Très grande |
| Spotted / a share / Identifying / Hint / Clues | Repérés / un partage / Identification / Indice / Indices |
| Requests / Request / requester | Demandes / Demander / demandeur |
| Alerts / Transfers / Storage / Trackers / Services | Alertes / Transferts / Stockage / Trackers / Services |
| Movie / Series / Season / Episode / a title | Film / Série / Saison / Épisode / un titre |
| Wanted / Not out yet / Downloaded / Added to library / In library | Recherché / Pas encore sorti / Téléchargé / Ajouts récents / Dans la bibliothèque |
| Monitor / Not monitored | Surveiller / Non surveillé |
| Search now / Interactive search / grab | Rechercher maintenant / Recherche interactive / récupérer |
| Add / Edit / Delete / Remove / Keep | Ajouter / Modifier / Supprimer / Retirer / Garder |
| Let it go / Ignore and wait | Laisser faire / Ignorer et attendre |
| Free up space / Space back / seeding only | Libérer de l'espace / Espace récupéré / en seed seulement |
| Planned deletion / Seed cleanup / Stuck removal | Suppression prévue / Nettoyage des seeds / Retrait d'un téléchargement bloqué |
| Import blocked / No source / Low ratio / Ratio back | Import bloqué / Aucune source / Ratio bas / Ratio revenu |
| Disable / Enable | Désactiver / Activer |
| Restart / Restarting / Container | Redémarrer / Redémarrage / Conteneur |
| Live now / Live Activity / Player / Viewer / playback | En direct / Activité en direct / Lecteur / Spectateur / lecture |
| Direct play / Direct stream / Transcoding | Lecture directe / Flux direct / Transcodage |
| Tile / Board / Tile gallery / view / Screens (the menu) | Tuile / Tableau / Galerie de tuiles / vue / Écrans |
| Widget / Home Screen / Lock Screen | Widget / écran d'accueil / écran verrouillé |
| Pair / pairing / This iPhone | Associer / association / Cet iPhone |
| What's new / Journal / Report | Nouveautés / Journal / Rapport |
| Quality profile / Folder / Series type / Next seasons | Profil de qualité / Dossier / Type de série / Prochaines saisons |
| Download client / indexer / custom format | Client de téléchargement / indexeur / format personnalisé |
| Release group / internal / edition | Groupe / interne / édition |
| Instance / Files on another server | Instance / Fichiers sur un autre serveur |
| Flow / Step / Event / Action | Flux / Étape / Événement / Action |
| Notify me when / Quiet | Me prévenir quand / Silencieux |
| Appearance / Theme / Custom color / Posters | Apparence / Thème / Couleur personnalisée / Affiches |
| answers / doesn't answer / stalled | répond / ne répond pas / à l'arrêt |
| Offline / Unavailable / Update required / Update available | Hors ligne / Indisponible / Mise à jour requise / Mise à jour disponible |
| Disk low / media disk / free | Disque presque plein / disque des médias / libre |
| Bonus points / seed time / mark / reading | Points bonus / durée de seed / repère / relevé |
