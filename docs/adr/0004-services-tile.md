# 4. The Services tile is always on the Home, and only shows

Nov 29, 2026 · Accepted · "opens no screen" superseded by [ADR 5](0005-services-sites.md)

## Context

The app had no place that said whether the services answer: an iPhone only heard of one when its
service down alert went off, minutes later, and nothing said all was well. A whole Services
screen was designed (each service's figures, switches to pause qBittorrent or turn a Prowlarr
indexer off) and then cut back for a first version: what matters is to see the state at a glance.

Most of what such a screen could show is already somewhere: a service down is an alert, a
problem an *arr reports is an alert, Seerr's pending requests are the Requests tile, Reclaimerr's
and Cleanuparr's removals are in Upcoming and To fix.

## Decision

- **The Services tile is always on the Home**, unless the iPhone hides it (GLOSSARY: Home tiles):
  the only tile that also says all is well. The exception to "a tile with nothing to show stays
  out".
- **It shows the state, nothing else**: a dot per service Quai Home reaches (answers or not, and
  since when while its service down alert is on), "All 8 answer" or "7 of 8 answer", and one line
  of figures no other tile shows (qBittorrent's speeds, what Jellyfin plays). It repeats no alert
  and opens no screen. The service down alert stays as it is: the alert is the notification and
  the history, the tile only the state now.
- **It acts on nothing.** No service control in this version: a switch on a service (a pause, an
  indexer) would be a new kind of write from the iPhone, for a need not yet seen.
- **Its reads are those the Home already makes** where they exist (Radarr's movies, Sonarr's
  series, Seerr's requests, Reclaimerr's candidates, Cleanuparr's strikes, Prowlarr's health),
  so a kept answer serves the tile; qBittorrent's transfer and Jellyfin's sessions are its own.

## Consequences

- A service answering a status page but not the read the tile makes (a key without the scope it
  needs) shows as not answering: the same read the rest of the app would fail on.
- A Services screen, or controls, can come later behind the tile without changing what it shows.
