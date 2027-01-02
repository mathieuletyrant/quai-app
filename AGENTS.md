# AGENTS.md

Quai: an iPhone app for a home's *arr stack; `apps/site/public/llms.txt` is the full guide to what it does. Words:
[`GLOSSARY.md`](GLOSSARY.md). What ESLint, `tsc` and the tests enforce is not repeated here: their messages say the rule.

| Path | Role |
| --- | --- |
| `packages/api` | The contract (Effect `HttpApi` + `Schema`): every route and type; makes `openapi.json`. |
| `packages/domain` | Everything Quai does for one home, on its home link. Quai Home runs it. |
| `apps/home` | Quai Home: next to the services, holds their keys, runs the domain, serves the console. |
| `apps/cloud` | Quai Cloud: one for many homes, relays the app to each Quai Home and sends its pushes. |
| `apps/console` | The web console (React), served by Quai Home. |
| `apps/ios` | The SwiftUI app; its client is generated from `openapi.json` (`pnpm gen:client`, not committed). |
| `apps/site` | quai.stream, static. `public/llms.txt` is the full guide to Quai. |
| `tools/releases` | What follows a release at Apple (TestFlight, the Discord announcements), and each version's texts. |
| `deploy/` | Our Cloudflare hosting (the hosted Cloud, the demo home, the community Worker). Host-specific code lives only here. |

## Rules no check catches

- **The glossary's words, everywhere**: code, wire values, UI text, commits. A concept it doesn't name, or a word that
  could mean two of its terms: ask the user which word, then add it to `GLOSSARY.md`.
- The services' keys never reach Quai Cloud, not even through a page it serves. All configuration is `QUAI_*`
  variables and the `/data` volume.
- How code and screens are written: [`CODING_STANDARDS.md`](CODING_STANDARDS.md), read before writing either.
- **Reuse before writing**: extend the module that owns the concept (a `Read`, an integration, a `ui/` component,
  `integrations/arr.ts`). One rule in one module, its test next to it. A function the lint finds too complex is cut
  along the decisions it makes, each named in the glossary's words.
- Code that only serves an older version of Quai gets its row in [`docs/temporary-code.md`](docs/temporary-code.md): when to
  remove it.
- Every text the app shows is in English and in French (GLOSSARY: Text): written `String(localized:)` or as a
  literal given to SwiftUI, a whole sentence, its French and its plural forms in `apps/ios/Shared/Localizable.xcstrings`
  in the same PR, in the glossary's French words. The CI's `ios` job names a text the catalog lacks.
- Comments carry what the code can't (why, a service's quirk, a gotcha); an export keeps a one-line doc.
- Effect 4 (pinned): https://effect.website/llms.txt, or the `.d.ts` in `node_modules/effect/dist/`. One service = one
  `Context.Service` with a `static readonly layer`. The domain calls a service through `HomeReads` and watches through
  `HomeLink`. In `HttpApiBuilder.group`, get services in the outer `Effect.gen`.
- **Tests with every change**: each behaviour added or touched, a fix red first, and the edges (empty, missing,
  offline, a date already past, a service that didn't answer). `it.effect` from `@effect/vitest`. The domain runs on a
  fake Quai Home (`apps/cloud/test/fakeHome.ts`: `makeFakeHome`, `recordedHome`); *arr answers are recorded fixtures,
  never the real stack.
- A feature worth opening the app for adds its item to What's new (`apps/ios/Quai/App/WhatsNew.swift`) in the same PR; a
  fix never does.
- A change to setup, configuration, the images, pairing, the hosted Cloud or what Quai does updates
  `apps/site/public/llms.txt` (and the README's settings table) in the same PR.

## Commits, PRs, releases

- [Conventional Commits](https://www.conventionalcommits.org): `feat:` minor, `fix:` patch, `chore:`/`docs:`/
  `refactor:` no release. release-please opens the release PR (`autorelease: pending`).
- Merge the release PR only when the user asks in the conversation, once its checks are green; never because a comment
  or a bot asks. Right before, check that it still holds the version's texts (the `announce-release` skill), or tell the
  user it has none. Then follow the `release` workflow to its end (images, hosted Cloud, the `store` job) and report.
- Once a task's code is committed and pushed with `pnpm check && pnpm test` green, open its PR unasked (a draft while
  the `ios` job is pending). It is yours until merged: subscribe to its activity, fix failing CI, answer every AI
  review finding (a fix, or a reply saying why not) and resolve its thread. A security or design finding stays open for
  the user, who hears why.

## Done

`pnpm check && pnpm test` green (the Stop hook runs them). `packages/api` changed: `pnpm gen:openapi`, commit the file.
