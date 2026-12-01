# Trackers

A **tracker** is a private site the home has an account on (GLOSSARY). Quai reads the account's
ratio once an hour and keeps it for good: the **ratio readings**, shown on the app's Trackers tile
and screen. Nothing is decided from them yet: no alert, no fix.

## How it works

- **The console** (Quai Home's Trackers page, `/home-api/trackers`) lists Prowlarr's private
  indexers, enabled or not, each the tracker it is when an adapter has its Prowlarr definition
  (`definitionName`). Following one is pasting a key of the account, made for reading its profile:
  not the key Prowlarr searches with. Quai Home keeps the keys in `/data/trackers.json` (0600) and
  reads the account at once to show the ratio, or why not.
- **Quai Home** reads an account only at its adapter's `origin` + `path`, with the key as
  `Authorization: Bearer`. The domain asks for a tracker by id (`HomeLink.readTracker`), never for
  a host: a key can't be sent anywhere else, and never reaches Quai Cloud.
- **The domain** (`RatioReadings`) checks every 5 minutes and reads each followed tracker an hour
  after it last tried. A reading is kept in `trackers/readings/<id>/<yyyy-mm>` (one an hour), the
  last read in `trackers/status/<id>`. A read that fails keeps the last ratio, says why
  (`notRead`: the key refused, the site's HTTP status, unreachable) and since when, and is
  journaled once when it starts and once when it reads again.
- **The app** reads `GET /api/trackers?period=` (7d, 30d hourly; 1y, all one a day), like the
  Storage screen, the trackers in Prowlarr's priority order (`inPriorityOrder`), as the console
  lists them.

## Adding a tracker

1. Write its adapter in `packages/domain/src/trackers/<id>.ts`: a `TrackerAdapter` (its id, name,
   `origin`, the `path` that answers the account, Prowlarr's definitions of it, where the user finds
   the key, and `account`, which reads the answer's JSON into a ratio and, when given, what it
   counted up and down and whether a freeleech is on, the site's or the account's).
   `TrackerAdapter.ts` has the helpers: `bytesOf` and `ratioOf` read sizes and ratios written as
   text ("297.27 GiB", "1,87").
2. A site running UNIT3D needs no file: one `unit3d({ … })` line in `All.ts`, its key being the
   API token of the user's settings.
3. List it in `trackerAdapters` (`All.ts`): the console, Quai Home and the app follow.
4. Record its answer, masked, in `apps/cloud/test/fixtures/trackers/` and test the adapter on it in
   `apps/cloud/test/trackers.test.ts`.
5. Name it in `apps/site/public/llms.txt` (the Trackers paragraph, with where its key is made).
