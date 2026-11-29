# Alerts

An **alert** is something wrong that may last: a service that stopped answering, the media disk
filling up, a problem an *arr reports about itself. It isn't a Live Activity, which follows
something that moves and ends soon (a download, a playback): a Live Activity left on the Lock
Screen for days says nothing new, and iOS ends it after 8 hours anyway. An alert is a plain
notification when it starts, another when it's over, and a line on the app's Home while it lasts.
What the stack has done on its own (a deletion carried out) is not an alert but *gone*: see
[ADR 2](adr/0002-gone-is-not-an-alert.md).

## The alerts

| Alert | Read from | Starts | Over | Setting |
| --- | --- | --- | --- | --- |
| Service down | each service Quai Home reaches, its status endpoint, every minute | no answer (or a 5xx) for N minutes | the first answer | N, 5 by default |
| Disk low | each media disk (the disks holding Radarr's and Sonarr's root folders, `/api/v3/diskspace` and `/api/v3/rootfolder`), every 10 minutes | under N % free | N + 2 % free, so it doesn't flap | N, 10 by default |
| *arr health | Radarr's and Sonarr's `/api/v3/health`, Prowlarr's `/api/v1/health` (with Prowlarr, their `/indexerstatus` and `/indexer` too), every 5 minutes | a check at the level or above appears | the check is gone | warnings and errors, or errors only (default) |
| Planned deletion | Reclaimerr's `/api/v1/candidates`, every minute | Reclaimerr plans to delete (or move) a title on its own, and again on its last day | deleted, kept, or let go in Quai: without a notification | on or off |

Each is on by default and turned off in the console's **Alerts** page. A kind turned off ends its
alerts without a notification and stops its reads, but the disk's: the media disks are still read
every hour, for the disk readings.

## How it works

- Each source is an integration's `alertWatcher` (`health.ts`, `disk.ts`, `arrHealth.ts`, `plannedDeletionAlert.ts`): its
  reading is an `AlertState`, *every alert of this kind and scope going on now* (scope: a service,
  or `disk`; with several media disks, `disk:<id>` each, named by what they hold: "The Shows disk is
  running low"). Those not listed are over. A reading that knows nothing new says nothing. A planned
  deletion is one alert per title, its id changing on the last day: the first days' alert ends
  silently (`silentOver`) and the last day's starts with its own notification.
- Settings saved before a kind existed get that kind's defaults; the others are kept.
- `Alerts.apply` compares it with the alerts going on, kept by Quai Home in `alerts/active`, so a
  restarted Cloud doesn't notify again. What starts and what ends is one notification each and one
  journal line (`alert.raised`, `alert.over`). One still going only gets its text updated (the
  disk's free space), without a notification.
- Notifications are APNs `alert` pushes on the app's own topic, with the same key as the Live
  Activities, to every iPhone that sent a notification token and didn't mute that kind
  (`mutedAlerts` in its preferences, Settings → Notifications in the app).
- An alert may offer buttons (`actions`, on the app's Home). An *arr health alert about providers
  failing (`IndexerStatusCheck`, `IndexerLongTermStatusCheck`, `IndexerProxyStatusCheck`,
  `DownloadClientStatusCheck`) offers **Test again**: `POST /api/alerts/{id}/test-again` has the *arr
  test every provider of that kind (`/indexer/testall`, `/indexerproxy/testall`,
  `/downloadclient/testall`). An *arr leaves a failing provider out for hours; a test that passes
  clears it at once, and its health is read again right after. A provider still failing answers the
  *arr's reason (`AlertActionFailed`).
- An indexer failing is reported by Prowlarr, and by Radarr and Sonarr, which reach it through
  Prowlarr: with Prowlarr reached, it is one **indexer alert**, in Prowlarr's scope
  (`arrHealth:prowlarr:indexer:<id>`), not three. Each *arr's `/indexerstatus` (the indexers it
  leaves out, `disabledTill` still ahead) and `/indexer` are watched with its health, every 5
  minutes; Radarr's and Sonarr's indexers synced from Prowlarr have a `baseUrl` ending with the
  Prowlarr indexer's id (`http://prowlarr:9696/12/`). The health's indexer checks
  (`IndexerStatusCheck`, `IndexerLongTermStatusCheck`) still say whether there is one, at the
  alert's level; the health messages are translated, so names are never read from them. The alert
  says where it fails ("Unavailable in Prowlarr, Radarr and Sonarr", or "Radarr can't reach it
  through Prowlarr" once Prowlarr recovered) and lasts until the last one stops leaving it out:
  Radarr and Sonarr keep their own backoff for hours. Its **Test again** has Prowlarr test its
  indexers, then Radarr and Sonarr theirs, stopping at the first still failing, whose name starts
  the reason ("Radarr: …").
  - Until an *arr's lists are read, or while they disagree with its health (one read a step ahead
    of the other), its indexer checks raise nothing, so the alert doesn't start, end and start again.
  - An indexer of Radarr's or Sonarr's own keeps that *arr's alert, as do lists an *arr doesn't
    answer (a 404, a shape Quai can't read). A 5xx or no answer keeps what was read.
  - While Prowlarr's health can't be read, Radarr's and Sonarr's failures of its indexers add
    nothing: its *service down* alert says it. Without Prowlarr reached, each *arr has its own alert.
- A planned deletion is worked out again every minute from the candidates last read, even when
  Reclaimerr answers the same: a title let go in Quai ends its alert, and the days count down.
- Settings live in `alerts/settings` at home. `GET /api/alerts` gives the app the alerts going on
  and the kinds turned on, for the Home's Alerts tile.
