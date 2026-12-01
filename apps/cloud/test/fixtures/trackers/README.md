# Trackers' account answers

Not recorded yet: each file follows the shape community tools read from the tracker (field names
and types), with made-up values and no personal data. Replace each with a recorded answer, masked,
as soon as one is: the adapters' tests then run on the real shape.

- `c411-profile.json`: C411's `GET /api/user/profile` (scope `profile:read`), as
  `Rombond/c411-exporter` decodes it. Bytes are integers; there is no ratio of its own.
- `v3x-me.json`: V3X's `GET /api/me` (right "My profile (read)"), the fields Tracker-Dashboard maps.
- `theoldschool-user.json`: UNIT3D's `GET /api/user` (`UserResource`, unwrapped), sizes and ratio
  as text.
