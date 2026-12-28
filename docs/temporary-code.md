# Temporary code

Code that only serves an older version of Quai, and what has to be true to remove it. Add a row in the PR that
writes such code, with a `Temporary (docs/temporary-code.md)` comment on it; remove both together. To see what is
left: `git grep "docs/temporary-code.md"`.

| Remove when | What | Why it's there |
| --- | --- | --- |
| No home runs a Quai Home from before 3.50 | `apps/ios/Quai/Server/RetiredFlowsMiddleware.swift`, its test (`RetiredFlowsTests.swift`), its lines in `ServerSession.swift` and `project.yml` | That Quai Home still answers flows of a *day*; the app's client refuses a whole list for one it doesn't know |
| No iPhone runs an app from before 3.52, and no home upgrades from before 3.52 | `DevicePreferences.viewers` (`packages/api/src/Devices.ts`), `followingChosenViewers` and `ownViewers` in `FlowStore.ts` (and `asking` in `FlowsHandlers.ts`), `Devices.viewers`, the viewers kept and heard again in `DevicesHandlers`' `savePreferences`, and their tests in `devices.test.ts` | Quai 3.50 and 3.51 chose the viewers for the whole iPhone, in Settings: its playback flows follow them, and they become the flows' own once its app chooses them flow by flow |
| No home runs a Quai Home from before 3.52 | `ViewersView`, `Connection.offersViewers`, `followedViewers` and `follow` (`Connection+Preferences.swift`), the Viewers row in `SettingsView.swift`, their tests in `ViewersTests.swift` | That Quai Home keeps the viewers for the whole iPhone: a flow's filter has none there |
| No iPhone runs an app from before 3.55 | `withSeerrListsInForYousPlace` in `apps/ios/Quai/Views/Home/HomeLayout.swift`, its use in `init(_:)` and its test (`aHomeArrangedBeforeTheSeerrListsHasThemInForYousPlace` in `HomeTilesTests.swift`) | An iPhone's Home arranged before the Seerr lists lists For you as a kind: the first Seerr list takes its place there, and For you leaves the Home |
| No home runs a Quai Home from before 3.55 | `Connection.readsSeerrLists` (`Connection+SeerrLists.swift`), its uses in `loadSeerrLists` and `HomeView.keeps`, its test in `SeerrListsTests.swift` | That Quai Home has no Seerr list to read, and drops a tile's extra large size at the next read |
| No home upgrades from before 3.50 | `followsDay` in `packages/domain/src/flows/FlowStore.ts`, its use in `prepared` and its test in `flowStore.test.ts` | Deletes the flows of a *day* that Quai Home kept; left there, they don't read any more |
| No iPhone runs an app from before 3.56 | `appReads.sabnzbd` and `isSabnzbdService` (`packages/api/src/AppReads.ts`), `AppReads.sabnzbd` and its line in `readable` (`packages/domain/src/http/AppReads.ts`), their tests in `appReads.test.ts` and `services.test.ts` | That app reads the services' names strictly, the torrent clients' among them: SABnzbd there would fail its whole answer |
| No iPhone runs an app from before 3.53 | `appReads.spotarr` and `isSpottingService` (`packages/api/src/AppReads.ts`), `AppReads.spotarr` and its line in `readable` (`packages/domain/src/http/AppReads.ts`), their tests in `appReads.test.ts` and `services.test.ts` | That app reads the services' names strictly: Spotarr among them would fail its whole answer |
