# Temporary code

Code that only serves an older version of Quai, and what has to be true to remove it. Add a row in the PR that
writes such code, with a `Temporary (docs/temporary-code.md)` comment on it; remove both together. To see what is
left: `git grep "docs/temporary-code.md"`.

| Remove when | What | Why it's there |
| --- | --- | --- |
| No home runs a Quai Home from before 3.50 | `apps/ios/Quai/Server/RetiredFlowsMiddleware.swift`, its test (`RetiredFlowsTests.swift`), its lines in `ServerSession.swift` and `project.yml` | That Quai Home still answers flows of a *day*; the app's client refuses a whole list for one it doesn't know |
| No home upgrades from before 3.50 | `followsDay` in `packages/domain/src/flows/FlowStore.ts`, its use in `prepared` and its test in `flowStore.test.ts` | Deletes the flows of a *day* that Quai Home kept; left there, they don't read any more |
