# Trackers' account answers

Recorded from real accounts on 2026-12-01, every text that isn't a number or a size replaced
with "…" and the ids with 0.

- `c411-profile.json`: C411's `GET /api/user/profile` (scope `profile:read`). Bytes are integers,
  `total` being `actual` plus `credit`; there is no ratio of its own.
- `v3x-me.json`: V3X's `GET /api/me` (right "My profile (read)"): bytes as numbers, its own ratio,
  the account's freeleech and the site's (`globalFreeleech`), and its ratio floor (`ratioFloor`).
- `theoldschool-user.json`: UNIT3D's `GET /api/user` (`UserResource`, unwrapped), sizes and ratio
  as text ("183.94 GiB", "51.45"); no freeleech said.
