# Alerts

An **alert** is something wrong that may last: a service that stopped answering, the media disk
filling up, a problem an *arr reports about itself. It isn't a Live Activity, which follows
something that moves and ends soon (a download, a playback): a Live Activity left on the Lock
Screen for days says nothing new, and iOS ends it after 8 hours anyway. An alert is a plain
notification when it starts, another when it's over, and a line on the app's Home while it lasts.
What the stack has done on its own (a deletion carried out) is not an alert but *gone*: see
[ADR 2](adr/0002-gone-is-not-an-alert.md). What waits for a decision (a deletion Reclaimerr plans, an
import blocked) is not an alert either but a fix, which can be notified too: see [To fix,
notified](#to-fix-notified).

## The alerts

| Alert | Read from | Starts | Over | Setting |
| --- | --- | --- | --- | --- |
| Service down | each service Quai Home reaches, its status endpoint, every minute | no answer (or a 5xx) for N minutes | the first answer | N, 5 by default |
| Disk low | each media disk (the disks holding Radarr's and Sonarr's root folders, `/api/v3/diskspace` and `/api/v3/rootfolder`), every 10 minutes | under N % free | N + 2 % free, so it doesn't flap | N, 10 by default |
| *arr health | Radarr's and Sonarr's `/api/v3/health`, Prowlarr's `/api/v1/health` (with two of them or more, their `/indexerstatus` and `/indexer` too), every 5 minutes | a check at the level or above appears | the check is gone | warnings and errors, or errors only (default) |

What is a problem is the home's; only the notifications are each iPhone's. The app's Settings →
Alerts has two sections:

- **This home**: for each kind, whether Quai watches it, and its setting above (`AlertSettings`,
  `alerts/settings`, `GET`/`PUT /api/alerts/settings`). The same for every iPhone, set from any of
  them: they decide what is an alert, on every Home and for every notification. A kind turned off
  isn't watched: its alerts end without a notification nor a journal line (they aren't over, nobody
  looks any more), and no reading of it is kept.
- **This iPhone · Notify me when**: for each kind, whether this iPhone is notified
  (`notifiedAlerts` in its preferences). Off, it gets no notification, but the alert still shows on
  its Home. A kind the home doesn't watch shows greyed: its choice is kept for when the home turns it
  back on.

Every kind is watched and notifies by default, at the defaults above. A home keeps the settings it
had (`alerts/settings`, set in the console's old Alerts page, then in no page while alerts were per
iPhone). An iPhone that never chose is notified of each kind it had on while alerts were per iPhone
(`alerts` in its preferences), else of every kind but those it had muted (`mutedAlerts`).

## How it works

- Quai Home watches the kinds the home turned on. Each source is an integration's `alertWatcher`
  (`health.ts`, `disk.ts`, `arrHealth.ts`): its reading is an
  `AlertState`, *every condition of this kind and scope going on now* (scope: a service, or `disk`;
  with several media disks, `disk:<id>` each, named by what they hold: "The Shows disk is running
  low"). Those not listed are over. A reading applies no threshold: it says what it measured
  (`Measure`): a service failing since its first failure of the streak (said at each failure, and at
  each heartbeat), each media disk's free share, each *arr problem from warnings up with its level
  (an indexer alert: the highest of the checks reporting it). A planned deletion was an alert
  until it became a fix notified: what a home stored of it (an alert going on, a muted kind) is
  left out.
- `isAlert` (`alerts/Decision.ts`) decides, with the home's settings: its kind watched, and its
  measure past the setting (failing for its minutes or more; under its percent, until its percent
  + 2; at its level or above). A service down says the home's minutes ("No answer for 15 minutes").
- `Alerts.apply` keeps the conditions in `alerts/active`, then decides and keeps the alerts in
  `alerts/on`, so a restart tells nothing again. What starts and what is over is one notification
  each to every iPhone notified of its kind (`Devices.alertRecipients`), and one journal line
  (`alert.raised`, `alert.over`). One still going only gets its text updated (the disk's free
  space), without a notification. Saving the home's settings decides again at once: a threshold
  moved starts or ends alerts. A home from when alerts were per iPhone has no `alerts/on` yet: what
  its iPhones were told (`alerts/iphones`) stands in, so nothing is told again; with neither, only
  what a reading raises is told, not what was already going on. An iPhone just paired sees on its
  Home what is going on.
- Notifications are APNs `alert` pushes on the app's own topic, with the same key as the Live
  Activities, to the iPhones that sent a notification token; one that didn't still sees its alerts
  on its Home.
- An alert may offer buttons (`actions`, on the app's Home). An *arr health alert about providers
  failing (`IndexerStatusCheck`, `IndexerLongTermStatusCheck`, `IndexerProxyStatusCheck`,
  `DownloadClientStatusCheck`) offers **Test again**: `POST /api/alerts/{id}/test-again` has the *arr
  test every provider of that kind (`/indexer/testall`, `/indexerproxy/testall`,
  `/downloadclient/testall`). An *arr leaves a failing provider out for hours; a test that passes
  clears it at once, and its health is read again right after. A provider still failing answers the
  *arr's reason (`AlertActionFailed`).
- An indexer is often in several *arrs: Prowlarr's, synced to Radarr and Sonarr, or the same
  tracker (or Jackett feed) set up in Radarr and Sonarr. With two *arrs reached or more, an indexer
  failing is one **indexer alert**, in the `indexers` scope, whichever of them leave it out, not
  one per *arr. Each *arr's `/indexerstatus` (the indexers it leaves out, `disabledTill` still
  ahead) and `/indexer` are watched with its health, every 5 minutes. An indexer is told apart
  across them (`what`) by the Prowlarr indexer it is (`prowlarr-12`: Radarr's and Sonarr's synced
  indexers have a `baseUrl` ending with its id, `http://prowlarr:9696/12/`), else by its `baseUrl`,
  else by its kind and name (`shared-<hash>`). The health's indexer checks (`IndexerStatusCheck`,
  `IndexerLongTermStatusCheck`) still say whether there is one, at the alert's level; the health
  messages are translated, so names are never read from them.
  - It's about (`source`, in the app and the journal) Prowlarr for one of Prowlarr's, else the
    first *arr reporting it. It says where it fails ("Unavailable in Prowlarr, Radarr and Sonarr";
    "Radarr can't reach it through Prowlarr" once Prowlarr recovered) and lasts until the last one
    stops leaving it out: Radarr and Sonarr keep their own backoff for hours.
  - Its **Test again** has each *arr reached test its indexers, Prowlarr first for one of its own,
    stopping at the first still failing, whose name starts the reason ("Radarr: …").
  - The indexer alerts are worked out only once every *arr reached has answered, its lists too:
    while one isn't (its *service down* alert says it, and Radarr marks every indexer of a
    Prowlarr down failing), or Quai Home has just started, they stay as they are rather than end
    and start again. Until an *arr's lists are read, one reporting an indexer failing has its own
    alerts kept as they are too: whether its check is its own alert or an indexer alert isn't
    known yet. An *arr's health a step ahead of its statuses (an indexer just recovered) raises
    nothing.
  - Lists an *arr doesn't answer (a 404, a shape Quai can't read) keep its own alert, as before; a
    5xx or no answer keeps what was read. With one *arr reached, it has its own alert.
- An iPhone's notifications live in its preferences (`notifiedAlerts`, `GET`/`PUT
  /api/devices/me/preferences`, answered as they stand even before it chose). The app of when
  alerts were per iPhone (3.8) reads `alerts` there (the home's thresholds, each kind on while it is
  notified) and saves its switches as its notifications; its thresholds are left aside.
  `GET /api/alerts` gives the alerts going on, the same on every iPhone, for the Home's alerts
  count and the Alerts screen (`enabled`: the kinds the home watches); the Storage screen's low disk
  follows the home's disk threshold, while it is watched. The Services tile's "not answering since"
  is the condition's, before the home's minutes.

## To fix, notified

A fix (the To fix list, [docs/flows.md](flows.md#the-to-fix-list)) waits for someone's decision. Which
kinds Quai watches is the home's, the same for every iPhone (Settings → To fix → This home;
`FixSettings` in `settings/fixes`, `GET`/`PUT /api/fixes/settings`, every kind until saved): a kind
turned off leaves the list and notifies no one, its hidden fixes kept for when it's watched again. Each
iPhone chooses, kind by kind, whether it hears of a new one (Settings → To fix; `fixes` in its
preferences): by default a planned deletion, an import blocked and a stuck removal, what goes away
or stays stuck on its own, and a low ratio and a ratio back (an account at risk, or one to use again);
no source and not monitored wait as long as they need, off until turned on. A planned deletion is notified when Reclaimerr plans it ("Up will be deleted in 5 days") and once
more on its last day ("tomorrow"), while it's still planned.

- `FixNotices` (`fixes/FixNotices.ts`) works the To fix list out (`Fixes.list`, the same reads as the
  app's) every 10 minutes while an iPhone that can be notified wants a kind the home watches; none:
  nothing is read, and it remembers that no kind is wanted.
  One cadence for every kind: the list is one computation, and none needs the minute.
- What it knows lives in `notices/fixes` at home (not under `fixes/`, where what the user hid
  is): the kinds wanted, the fixes on the list, the planned deletions whose last day was notified.
  A fix not there last time, of a kind wanted then, is new: one notification to each iPhone that
  wants its kind, and a journal line (`fix.found`, in the app's journal). A kind wanted since, or
  watched again by the home (or the first reading), starts from what is there, without a word; a restart notifies nothing again.
  What the user hid stays known: it says nothing when it shows again. A fix not listed again is
  forgotten (back later, it's a new one), unless its service couldn't be read this time.
- The notification's thread is `fix.<kind>`, and it carries `open: "fixes"`: tapping it opens the
  To fix list.
- A planned deletion's notification has two buttons, **Keep** and **Let it go** (`aps.category`
  `fix.plannedDeletion`, the fix's id in `fix`): pressed, the app sends the same decision as the To fix
  list's buttons (`/api/fixes/{id}/keep`, `/let-go`) in the background, without opening. Not
  through (no network): the fix stays on the list.

