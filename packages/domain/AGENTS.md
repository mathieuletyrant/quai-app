# The domain

- One home at a time: a service holds one home's state, never looks another up; a new per-home service goes in
  `HomeServices` (`App.ts`). What isn't a home's (`Apns`, `PublicAccess`, `ServerInfo`) is only an interface here.
- A home link may be offline, a call may fail or time out: nothing here assumes Quai Home or a fake one runs it.
- A write that replaces a whole document of a service (Cleanuparr's settings) reads it, changes one field and sends the
  rest back as it came, one at a time.
- A read is defined once, as a `Read<A>` (service, path, schema): `HomeReads` reads it, `watchOf` watches it,
  `readSnapshot` decodes its snapshots. Never a second path or decode for the same GET.
- One adapter per media kind (`fixes/movies.ts`, `fixes/series.ts` implement `MediaFixes`); `Fixes.ts` only
  orchestrates. What can be decided without a call is a pure function with its own test.
- One decision per action: the HTTP route and the Live Activity button call the same service function
  (`Seerr.decide`), which checks the state it acts on.
- A tracker is one `TrackerAdapter` in `trackers/`, listed in `trackers/All.ts`; the domain names a tracker by id,
  never by host.
