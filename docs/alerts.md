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

Each iPhone sets its own, in the app (Settings → Alerts), in two parts that don't mean the same:

- **Notify me when**: for each kind, whether this iPhone is notified (`enabled`). Off, it gets no
  notification, but the alert still shows in its app: the Home's count, the Alerts screen.
- **When it's an alert**: the thresholds above. They decide what is an alert on this iPhone, for
  what it sees and for what notifies it. Two iPhones can differ: Radarr down for 5 minutes is an
  alert on one, after 15 on the other.

Each kind notifies by default, at the defaults above; an iPhone that never saved its own starts from
the home's settings of before alerts were per iPhone (the console's old Alerts page,
`alerts/settings`), with the kinds it had muted (`mutedAlerts`) not notified. Every kind is watched,
whoever is notified of it, since every alert shows in the app.

## How it works

- Quai Home watches once and each iPhone decides. Each source is an integration's `alertWatcher`
  (`health.ts`, `disk.ts`, `arrHealth.ts`): its reading is an
  `AlertState`, *every condition of this kind and scope going on now* (scope: a service, or `disk`;
  with several media disks, `disk:<id>` each, named by what they hold: "The Shows disk is running
  low"). Those not listed are over. A reading applies no threshold: it says what it measured
  (`Measure`): a service failing since its first failure of the streak (said at each failure, and at
  each heartbeat), each media disk's free share, each *arr problem from warnings up with its level
  (an indexer alert: the highest of the checks reporting it). A planned deletion was an alert
  until it became a fix notified: what a home stored of it (an alert going on, a muted kind) is
  left out.
- `isAlertFor` (`alerts/ForIphone.ts`) decides for one iPhone: its kind on, and its measure past
  that iPhone's setting (failing for its minutes or more; under its percent, until its percent + 2;
  at its level or above). A service down says that iPhone's minutes ("No answer for 15 minutes").
- `Alerts.apply` keeps the conditions in `alerts/active`, then decides for each iPhone and keeps
  what each was told in `alerts/iphones`, so a restart tells nothing again. What starts and what
  ends for an iPhone is one notification each to it; the journal has one line when an alert starts
  for its first iPhone (`alert.raised`) and one when it ends for its last (`alert.over`). One still
  going only gets its text updated (the disk's free space), without a notification. An iPhone never
  decided for (just paired) hears only of what starts after, and sees on its Home what is going on.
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
- An iPhone's settings live in its preferences (`alerts`, `GET`/`PUT /api/devices/me/preferences`,
  answered with the settings as they stand even before it saved its own); saving them decides again
  at once. `GET /api/alerts` gives the asking iPhone its alerts going on by its thresholds, notified
  or not, for the Home's alerts count and the Alerts screen it opens (`enabled`: every kind, all
  watched); the Storage screen's low disk follows its disk threshold too. The Services tile's "not answering since" is the condition's, whatever any
  iPhone's minutes.

## To fix, notified

A fix (the To fix list, [docs/flows.md](flows.md#the-to-fix-list)) waits for someone's decision. Each
iPhone chooses, kind by kind, whether it hears of a new one (Settings → To fix; `fixes` in its
preferences): by default a planned deletion, an import blocked and a stuck removal, what goes away
or stays stuck on its own; no source and not monitored wait as long as they need, off until turned
on. A planned deletion is notified when Reclaimerr plans it ("Up will be deleted in 5 days") and once
more on its last day ("tomorrow"), while it's still planned.

- `FixNotices` (`fixes/FixNotices.ts`) works the To fix list out (`Fixes.list`, the same reads as the
  app's) every 10 minutes while an iPhone that can be notified wants a kind; none: nothing is read.
  One cadence for every kind: the list is one computation, and none needs the minute.
- What it knows lives in `notices/fixes` at home (not under `fixes/`, where what the user hid
  is): the kinds wanted, the fixes on the list, the planned deletions whose last day was notified.
  A fix not there last time, of a kind wanted then, is new: one notification to each iPhone that
  wants its kind, and a journal line (`fix.found`, in the app's journal). A kind wanted since (or
  the first reading) starts from what is there, without a word; a restart notifies nothing again.
  What the user hid stays known: it says nothing when it shows again. A fix not listed again is
  forgotten (back later, it's a new one), unless its service couldn't be read this time.
- The notification's thread is `fix.<kind>`, and it carries `open: "fixes"`: tapping it opens the
  To fix list.
- A planned deletion's notification has two buttons, **Keep** and **Let it go** (`aps.category`
  `fix.plannedDeletion`, the fix's id in `fix`): pressed, the app sends the same decision as the To fix
  list's buttons (`/api/fixes/{id}/keep`, `/let-go`) in the background, without opening. Not
  through (no network): the fix stays on the list.

