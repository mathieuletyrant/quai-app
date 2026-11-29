# 5. The Services tile opens each service's site

Nov 29, 2026 · Accepted · amends [ADR 4](0004-services-tile.md)

## Context

The household still opens the services' own sites (Seerr to look around, qBittorrent, Jellyfin's
dashboard, Radarr to fix a title by hand), at home and away. Their addresses lived in bookmarks,
different at home (a LAN address) and away (a tunnel behind a sign-in). Quai already knew Radarr's
and Sonarr's web addresses for the Library's "Open in Radarr", from the environment only.

## Decision

- **Every service has web addresses**: one at home, one from outside, either optional, set in the
  environment (`QUAI_<SERVICE>_WEB_URL`, `QUAI_<SERVICE>_PUBLIC_URL`), each one winning, or in the
  console's Services page. They are not the address Quai Home calls the service at, so they can be
  set there even when the environment sets that address and key.
- **The Services tile opens the Services screen**, against ADR 4's "opens no screen": each service
  Quai Home reaches, whether it answers, and its site in one tap. It still acts on nothing.
- **The app opens the first web address that answers, else the last**, as for "Open the console":
  any HTTP answer within 3 seconds counts (a proxy's sign-in page too). It works at home, away, on a
  VPN, without asking where the iPhone is. A title's page in Radarr or Sonarr follows the same rule
  instead of guessing from the address the app reaches Quai at.
- **The default browser opens the site**, which keeps the user's sign-ins (a Cloudflare Access
  session, saved passwords) between two taps.

## Consequences

- Away from home, a tap waits for the address at home to fail before the one from outside opens:
  at most 3 seconds, usually far less (no route to a home address on mobile data).
- The web addresses pass through Quai Cloud in the app relay, like everything the app reads. They
  are addresses, never keys.
- A service with no web address shows on the screen without a link, and says so.
