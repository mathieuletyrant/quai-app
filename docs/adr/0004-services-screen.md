# 4. The Services screen repeats nothing, and its controls come from the integrations

Nov 29, 2026 · Accepted

## Context

The app had no place to see the services themselves: whether each one answers, a few figures, and
a switch or two to change how one runs from the iPhone (pause every download while playing a
game, turn an indexer off). Most of what could go there is already somewhere: a service down is
an alert, a problem an *arr reports is an alert, Seerr's pending requests are the Requests tile,
Reclaimerr's and Cleanuparr's removals are in Upcoming and To fix.

A screen that copies them all would say each thing twice and drift from the place that owns it.
And a list of controls written into the app would need a new app build for every one, while the
indexers of a home are only known once Prowlarr is read.

## Decision

- **The Services screen repeats nothing shown elsewhere** (GLOSSARY: Services screen). A service
  with an alert going on says how many and opens them; Seerr, Reclaimerr and Cleanuparr show only
  whether they answer. Its figures are those no other screen shows: titles, missing and queue in
  Radarr and Sonarr, qBittorrent's speeds, Prowlarr's indexers searching, Jellyfin's playbacks.
  The service down alert stays as it is: the alert is the notification and the history, the
  screen only the state now.
- **The Services tile is always on the Home**, unless the iPhone hides it: the only tile that
  says all is well. An exception to "a tile with nothing to show stays out".
- **Service controls are declared by the domain, drawn as they come by the app**. The route lists
  each service's controls (an id, a label, on or off, a note, whether it shows on the screen) and
  one route turns a control on or off by its id. The app knows no control: a new one, or a home's
  fifteenth indexer, needs no app change. A control id is made and read in one module
  (`services/ControlId.ts`).
- **A control is a switch, applied at once, with no confirmation**: one that can't lose anything
  and is turned back as fast. Nothing that deletes, restarts or downloads again is a control.
  Each use is a journal line, with the iPhone and how it went; any paired iPhone may use them.
- First controls: qBittorrent's "Pause every download" (the unfinished torrents only, so seeding
  goes on), and one switch per Prowlarr indexer (its own *enable*). Prowlarr pausing an indexer
  after failures is shown as a note on its switch, which doesn't change it.

## Consequences

- Prowlarr is read for its indexers (`GET /api/v1/indexer`, `/api/v1/indexerstatus`) and written
  one indexer at a time, the whole document sent back with one field changed.
- Only the indexers not searching show on the Services screen; all of them are on Prowlarr's page.
- A control the domain no longer offers is a 404: an older app showing it gets a refusal in words.
