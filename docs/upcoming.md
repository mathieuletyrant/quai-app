# Upcoming

What the stack will do on its own, by date, in the iOS app (words: [GLOSSARY](../GLOSSARY.md)). It only
shows: acting on a row happens where it already can (To fix). No console page.

## The screen

- Opened from the Home's **Upcoming** tile, which replaces the Today tile and `ReleasesView`. The tile
  shows the three soonest rows, whatever their day, and one line on what goes this week ("1 Reclaimerr
  deletion this week"). It is hidden when nothing is planned with a date.
- Filters **All / Coming / Going**, then periods **Today**, **This week** (next 7 days), **This month**
  (the rest of the calendar month), then one part per calendar month, named "December", with the year
  when it isn't this year's ("October 2027"). This week rolls from today; months are calendar months.
- A row: the service's name in small coloured capitals above the title (blue for what comes, orange for
  what goes), the title (cut when long, the episode always shown), the date. Today shows the time only; elsewhere the weekday and
  date ("Wed Dec 16", a range "Thu–Sun, Nov 26–29", across months "Mon Nov 30 – Sun Dec 6"). Under a
  month's name a range drops its weekdays ("Oct 28–31", "Oct 28 – Nov 3"); the Home tile keeps them. The date
  line never wraps. Nothing about the download's progress.
- After the date, **· +74 GB** in green, only when the space really comes back at that row's moment (see
  Space back). Otherwise nothing.
- A release opens its title, as the Library does. A deletion or a stuck removal opens To fix, where its
  card is. A seed cleanup opens nothing.

## Coming

Monitored movies and episodes **without a file** that Radarr and Sonarr release in the next 14 days. A
title leaves the list once imported, even on its day. A series' episodes of one day are one row ("S02E05–E06"), at the
first one's time. Seerr requests: later.

## Going

- **Reclaimerr**: deletions in state `scheduled`, `eligible` or `postponed`, at the run of its deletion
  task (`GET /api/v1/tasks/delete_cleanup_candidates`, its next run and its cron or interval) from
  `auto_delete_eligible_at` on: "today 03:00", not the day the delay ends. Not `disabled`, `protected`,
  `canceled` or `blocked` (Reclaimerr 0.6.19 and later: held by a protection or a pending request), and none while the task is off. Without the task (a key lacking `tasks:read`) or a schedule Quai can't follow, "earliest" the day the delay ends.
- **Cleanuparr**, stuck removals: one row per download, "Earliest 14:30", since it goes only if still stuck.
- **Cleanuparr**, seed cleanups (download cleaner): one row per week ("14 torrents"). Due at completion +
  the rule's max seed time, then the job's next run. Public torrents removed at once are not shown;
  ratio-only rules, with no date, are grouped apart.

## Space back

With hardlinks a title's space comes back only when its library copy and every torrent seeding the same
files (cross-seeds too) are gone. So the "+X GB" sits on the row of the **last** of these: a Reclaimerr
deletion whose torrent still seeds shows nothing, and its size shows on the week its seed cleanup lands.

- Library → torrent: the *arr history's grabs (`downloadId`, the torrent hash), read from a day before
  the oldest torrent. A season pack names its season; a multi-season pack is the whole series.
- Hardlinks or copies: Radarr's and Sonarr's media management setting.
- A title the *arr lists with no file is gone; one it doesn't list may have been removed without its
  files: not gone.
- A Reclaimerr movie version is the Radarr movie only when they weigh the same (within 2 %).
- Cross-seeds: same name and size in qBittorrent. A torrent Quai can't place (no grab: added by hand,
  older than the history, another name) keeps a hardlinked deletion from freeing anything when it may
  hold its files: a cross-seed of a release Radarr or Sonarr grabbed for that title (its name, or its
  size within 0.1 % of the size its indexer listed), or every word of the title in its name. A
  torrent that only weighs about what the deletion does holds nothing of it.
- A seed cleanup's date is exact for a seed time; the latest for a rule with a ratio too; the earliest
  (maybe never) for a rule that waits for seeders or inactivity. A row gets the space only when its
  moment is surely the last copy going.
- A Cleanuparr rule Quai can't evaluate (trackers, privacy unknown) before the one that matches: the
  torrent has no plan. A stopped torrent gets no closer to its limits.
- qBittorrent didn't answer: the releases, deletions and stuck removals stay; the seed cleanups (made
  from its torrents) and the "+X GB" go, and a line says so.

## States

A service Quai Home doesn't reach is never mentioned. One that didn't answer gets a line at the top
("Cleanuparr didn't answer: …"). Quai Home offline: the whole screen says Quai Cloud isn't reachable.

## Built once

- Releases are read for a range of days; Today's releases, the tile and the Live Activity read one day.
- Deletions and stuck removals come from the functions that feed To fix and the Planned deletion alert.
- Reads: Cleanuparr `GET /api/configuration/download_cleaner` and `GET /api/jobs/DownloadCleaner`,
  Radarr's and Sonarr's `GET /api/v3/config/mediamanagement`, and Reclaimerr's
  `GET /api/v1/tasks/delete_cleanup_candidates`, when its deletion task runs (`readDeletionTask`).
- Code: `upcoming/Rows.ts` (the rows), `reclaimerr.ts` `plannedDeletions` (the planned deletions, read once), `upcoming/SpaceInputs.ts` and `upcoming/SpaceBack.ts` (the space),
  `seedCleanups` in `integrations/cleanuparr.ts`, all pure and tested; `upcoming/Upcoming.ts` reads, and
  keeps in memory the space back it showed for each planned deletion (`upcoming/ShownSpaceBack.ts`): when
  Reclaimerr carries it out and the stack, read again then, can't say it, Gone says that one.

## Later

The disk projection curve, Seerr requests in Coming, a "Keep seeding" button.
