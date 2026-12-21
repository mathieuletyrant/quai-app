# Search through Radarr and Sonarr

The *Search* asks Radarr and Sonarr (their lookup, TMDB's and TVDB's data), never Seerr, so a home
without Seerr finds and *adds* titles too. Seerr is left to what only it does: requesting (an iPhone
with a *Requester*), the Requests screen and flow, the "Requested" state of a title, *For you* and
*Title info*. An *add* takes nothing from Seerr either, even in a home with it: the profile, folder
and tags are those of the title last added to Radarr or Sonarr, by anyone; Seerr's own apply only
to its requests, when it approves them.

A title is added with the id its service adds it by: a movie by its TMDB id (Radarr's), a series by
its TVDB id (Sonarr's, which its lookup always gives). A series' TMDB id serves only to meet Seerr
(its state, a request, *Title info*); one Sonarr knows without it can be added, not requested. A
title known only by its TMDB id (from *For you*, a *Person page*, a recommendation) is found in
Sonarr by `tmdb:<id>`.

## Considered Options

- **Seerr's search, as before**: it ranks French titles better and names series in French, where
  Sonarr names them in English and can list one far down ("Le Bureau des légendes" finds "The
  Bureau" 17th of 20). Dropped: without Seerr nothing could be found or added, and two searches would
  have been two things to explain and test.
- **Seerr's search when there is one, Radarr's and Sonarr's otherwise**: the same title would have
  been found differently from one home to the next.
- **The TMDB id for every title**: what the app already sent. A series Sonarr doesn't link to TMDB
  (its `tmdbId` is 0, though TMDB has it) could then not be added at all.
- **Our own ranking of the results**: of little help while Sonarr gives only the English title.
  Each service's order is kept, a movie and a series in turn.

## Consequences

A series in a season count TMDB and TVDB disagree on (anime above all) is chosen from Sonarr's
seasons when added, from Seerr's when requested.
