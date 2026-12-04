# iOS app

- Quai's refusals become a `ConnectionError` in `QuaiErrorsMiddleware` only, proxy refusals in
  `AccessHeadersMiddleware`. A call reads only its success (`try await client.listFixes().ok.body.json`): no `switch`
  over an `Output`, no error message per route.
- A request is signed in `SigningMiddleware` only; `RequestSigningTests` holds the same key and signature as the
  server's tests: change one side, change the other.
- Without a Mac: `pnpm test` checks the generated client's contract, then open the PR (a draft): the `ios` CI job
  builds, tests and posts screenshots (`QuaiTests/AppScreenshots.swift`). A view change is done when its screenshot
  looks right. Before pushing Swift: `scripts/format.sh` and `scripts/lint.sh`.
- App Store screenshots: change `AppStore/index.html`, render with `AppStore/render.mjs`; never edit a PNG.
- A new entitlement goes in `project.yml` (an extension's: in `scripts/sign-archive.sh` too).
- `QuaiIntents` runs when the app doesn't: what it needs lives in the shared Keychain, never UserDefaults; code only the
  app runs sits under `#if !INTENTS_EXTENSION`.
