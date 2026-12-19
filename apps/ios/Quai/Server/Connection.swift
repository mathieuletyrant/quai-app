import ActivityKit
import Foundation
import Observation
import OpenAPIRuntime
import OpenAPIURLSession

/// Where the link to the server stands.
enum ServerStatus: Equatable {
    /// Nothing has answered yet since launch or pairing.
    case connecting
    case connected
    /// The last refresh failed: `Connection.lastError` says why.
    case unreachable

    var label: String {
        switch self {
        case .connecting: "Connecting"
        case .connected: "Connected"
        case .unreachable: "Not reachable"
        }
    }
}

/// The link between this iPhone and its Quai server: pairing, tokens, and the running activities.
@MainActor @Observable
final class Connection {
    private(set) var serverURL: URL?
    private(set) var activities: [Components.Schemas.RunningActivity] = []
    /// What each flow's activities follow, by flow id: the Home groups activities by it.
    private(set) var flowSubjects: [String: Components.Schemas.FlowSubject] = [:]
    /// The last error of the activities' refresh (the Home and Activity tabs show it).
    private(set) var lastError: String?
    /// Why the last pairing failed, for the diagnostics of an iPhone not paired yet.
    private(set) var pairingError: String?
    /// The home's movies and series, once loaded.
    private(set) var library: Components.Schemas.Library?
    private(set) var libraryError: String?
    private(set) var fixes: Components.Schemas.Fixes?
    private(set) var fixesError: String?
    /// Seerr's requests waiting for approval, once loaded.
    private(set) var requests: Components.Schemas.MediaRequests?
    private(set) var requestsError: String?
    /// For you: ideas of titles to add, from the library, once loaded.
    private(set) var suggestions: Components.Schemas.Suggestions?
    private(set) var suggestionsError: String?
    /// What's coming and going, once loaded.
    private(set) var upcoming: Components.Schemas.Upcoming?
    private(set) var upcomingError: String?
    /// The media disks over the Storage screen's period, once loaded.
    private(set) var storage: Components.Schemas.Storage?
    private(set) var storageError: String?
    /// Free up space's titles, those whose torrents only seed, once loaded.
    private(set) var seedingOnly: Components.Schemas.SeedingOnly?
    private(set) var seedingOnlyError: String?
    /// The trackers' ratios over the Trackers screen's period, once loaded.
    private(set) var trackers: Components.Schemas.Trackers?
    private(set) var trackersError: String?
    /// The period the Trackers screen asked last: what an action reads again.
    @ObservationIgnored private var trackersPeriod = StoragePeriod.month
    /// The trackers and the other indexers, as the Home's Trackers tile reads them: over its week, not the screen's period.
    private(set) var trackersTile: Components.Schemas.Trackers?
    private(set) var trackersTileError: String?
    /// The Home's tiles as this iPhone ordered and hid them; the app's order until its preferences are read.
    private(set) var homeLayout = HomeLayout.standard
    /// This iPhone's own flows, as last read; nil until read once.
    private(set) var flows: [Components.Schemas.IphoneFlow]?
    /// This iPhone's preferences as last read (notifications, Home tiles); nil until read once.
    private(set) var devicePreferences: Components.Schemas.DevicePreferences?
    /// The events and buttons flows are built from, as last read; nil until read once.
    private(set) var flowCatalog: FlowCatalog?
    /// The Seerr users this iPhone can request as, as last read; nil until read once.
    private(set) var seerrUsers: Components.Schemas.SeerrUsers?
    /// Bumped by each save: a read that started before one doesn't undo it.
    private var preferencesSaves = 0
    /// The home's alert settings (which kinds Quai watches, their thresholds), as last read; nil until read once.
    private(set) var alertSettings: Components.Schemas.AlertSettings?
    private var alertSettingsSaves = 0
    private(set) var fixSettings: Components.Schemas.FixSettings?
    private var fixSettingsSaves = 0
    /// Whether each service Quai Home reaches answers, once loaded (the Home's Services tile).
    private(set) var services: Components.Schemas.ServicesOverview?
    private(set) var servicesError: String?
    /// The alerts going on, and the kinds turned on.
    private(set) var alerts: Components.Schemas.ActiveAlerts?
    /// The journal, newest first: the first page, then the older ones the Activity tab asked for.
    private(set) var journal: [Components.Schemas.JournalEntry] = []
    private(set) var journalHasMore = false
    private(set) var journalError: String?
    /// What Quai Home said of itself, read through the Cloud: its version, the Cloud's, the update out.
    private(set) var health: Components.Schemas.Health?
    private var session: ServerSession?
    private var pendingPlayback = PendingPlayback()
    /// The search for an address that answers, while one runs.
    private var connecting: Task<(url: URL, client: Client), any Error>?
    /// Reads waiting to try again: still looking for the server.
    private var retries = 0
    /// Arrives from ActivityKit at any time, before or after pairing.
    private var pushToStartToken: String?
    /// The APNs token for notifications, from the last registration: sent at pairing, and again
    /// each time the app comes to the front, so one failed send doesn't leave the iPhone without alerts.
    private var notificationToken: String?

    /// How long every read waits before going out (DEBUG only), so the screenshot tests can
    /// photograph the loading states.
    @ObservationIgnored var readDelay: Duration?

    var isPaired: Bool { session != nil }
    /// A refresh of the activities has reached the server since pairing or launch.
    private var hasAnswered = false
    /// Where the link to the server stands: what Settings says and the Home's title shows.
    var status: ServerStatus {
        if lastError != nil { return .unreachable }
        if hasAnswered { return .connected }
        return .connecting
    }
    /// Looking for an address that answers, or about to try again.
    var isSearching: Bool { connecting != nil || retries > 0 }
    /// Every address this iPhone may reach the server at, the local one first.
    var serverURLs: [URL] { session?.urls ?? [] }
    /// Quai Home's console addresses, as the pairing code gave them: Quai Cloud serves none.
    var consoleURLs: [URL] { session?.consoleURLs ?? [] }

    /// The console address that works from where the iPhone is now.
    func consoleToOpen() async -> URL? {
        await addressToOpen(consoleURLs)
    }

    /// The web address of a site (a service's, a title's page in Radarr) that works from where the
    /// iPhone is now: at home if it answers there, else from outside.
    func siteToOpen(_ webUrls: [String]?) async -> URL? {
        await addressToOpen((webUrls ?? []).compactMap(URL.init(string:)))
    }

    private func addressToOpen(_ urls: [URL]) async -> URL? {
        await ServerSession.addressToOpen(urls) { await ServerSession.answers($0) }
    }
    /// What the proxy in front of the public address requires.
    var accessHeaders: [AccessHeader] { session?.accessHeaders ?? [] }

    /// Builds from Xcode reach APNs development; TestFlight and the App Store, production.
    static var apnsEnvironment: Components.Schemas.ApnsEnvironment {
        #if DEBUG
            .development
        #else
            .production
        #endif
    }

    init() {
        session = ServerSession.stored()
        serverURL = session?.urls.first
    }

    // MARK: Pairing

    /// Throws a `PairingError`, which names the Quai Cloud asked.
    func pair(_ link: PairingLink, name: String) async throws {
        do {
            try await spendCode(of: link, name: name)
            pairingError = nil
            AppLog.info("Paired with \(serverURL?.host() ?? "Quai Cloud")", .pairing)
        } catch {
            let failure = PairingError.naming(link.serverURLs, in: error)
            pairingError = failure.message(replacing: pairingError)
            AppLog.error("Pairing failed: \(failure.localizedDescription)", .pairing)
            throw failure
        }
    }

    private func spendCode(of link: PairingLink, name: String) async throws {
        let url = try await ServerSession.firstReachable(link.serverURLs, accessHeaders: link.accessHeaders)
        let middlewares: [any ClientMiddleware] = [
            RequestLogMiddleware(), QuaiErrorsMiddleware(), AccessHeadersMiddleware(headers: link.accessHeaders),
        ]
        let client = Client(serverURL: url, transport: URLSessionTransport(), middlewares: middlewares)
        // A key of this pairing's own: the home will answer only what it signs.
        let deviceKey = DeviceKey()
        let body = Components.Schemas.PairDevice(
            code: link.code,
            name: name,
            apnsEnvironment: Self.apnsEnvironment,
            pushToStartToken: pushToStartToken,
            timeZone: TimeZone.current.identifier,
            notificationToken: notificationToken,
            deviceKey: deviceKey.publicKey
        )
        let paired = try await client.pairDevice(body: .json(body)).ok.body.json
        let session = ServerSession(
            token: paired.token,
            urls: ServerSession.pairedURLs(link.serverURLs, answered: url),
            accessHeaders: link.accessHeaders,
            consoleURLs: link.consoleURLs,
            deviceKey: deviceKey
        )
        session.save()
        self.session = session
        serverURL = url
        connecting = nil
        lastError = nil
        await refresh()
    }

    /// Typed in Settings → Connection, for a proxy set up after pairing. Saved in the Keychain.
    func setAccessHeaders(_ headers: [AccessHeader]) async {
        guard var session else { return }
        session.accessHeaders = headers
        session.save()
        self.session = session
        connecting = nil
        await refresh()
    }

    /// Disconnecting from Settings: the home is told, so it stops pushing to this iPhone. Told in the
    /// background, tried again a few times: leaving never waits for a home out of reach. One from
    /// before this route doesn't know it, and keeps the iPhone until the console removes it.
    func leave() {
        if let session {
            Task {
                for delay in BackgroundCall.delays {
                    try? await Task.sleep(for: delay)
                    if await (try? session.connect().client.leaveHome().noContent) != nil { return }
                }
            }
        }
        disconnect()
    }

    func disconnect() {
        ServerSession.clear()
        PendingReports.clear()
        session = nil
        connecting = nil
        serverURL = nil
        pairingError = nil
        hasAnswered = false
        activities = []
        flowSubjects = [:]
        library = nil
        libraryError = nil
        fixes = nil
        fixesError = nil
        requests = nil
        requestsError = nil
        suggestions = nil
        suggestionsError = nil
        upcoming = nil
        upcomingError = nil
        storage = nil
        storageError = nil
        seedingOnly = nil
        seedingOnlyError = nil
        trackers = nil
        trackersError = nil
        trackersTile = nil
        trackersTileError = nil
        services = nil
        servicesError = nil
        alerts = nil
        homeLayout = .standard
        flows = nil
        devicePreferences = nil
        flowCatalog = nil
        seerrUsers = nil
        alertSettings = nil
        fixSettings = nil
        journal = []
        journalHasMore = false
        journalError = nil
        health = nil
    }

    /// Reads Quai Home's health through Quai Cloud: Settings shows the versions and the update.
    func loadHealth() async {
        if let read = try? await reading({ try await $0.getHealth().ok.body.json }) { health = read }
    }

    /// What to paste in a bug report: this app, the versions, the connection, the last error.
    func diagnostics(at date: Date = .now) -> String {
        Diagnostics.report(.init(
            app: Diagnostics.appVersion(Bundle.main),
            system: Diagnostics.systemVersion,
            server: serverURL?.host() ?? serverURL?.absoluteString,
            status: isPaired ? status.label : "Not paired",
            lastError: lastError ?? pairingError,
            homeVersion: health?.version,
            cloudVersion: health?.cloudVersion,
            update: health?.update?.version,
            push: Self.apnsEnvironment == .development ? "development" : "production"
        ), at: date)
    }

    /// Quai Home's part of a report: its logs and the journal's last page, read now.
    func homeReport() async throws -> Components.Schemas.HomeReport {
        try await reading { try await $0.getHomeReport().ok.body.json }
    }

    /// What a report must never carry, should a line have caught it: this iPhone's token.
    var reportSecrets: [String] {
        session.map { [$0.token] } ?? []
    }

    // MARK: Preferences

    func preferences() async throws -> Components.Schemas.DevicePreferences {
        try await reading { try await $0.getPreferences().ok.body.json }
    }

    func save(_ preferences: Components.Schemas.DevicePreferences) async throws {
        // The Home follows at once; a failed save is said where it was made.
        homeLayout = HomeLayout(preferences.homeTiles)
        devicePreferences = preferences
        preferencesSaves += 1
        _ = try await requiredClient().savePreferences(body: .json(preferences)).ok
    }

    // MARK: Flows, this iPhone's own

    /// This iPhone's flows in full, as the editor changes them; a playback flow with the players
    /// (GLOSSARY) it can follow. Another iPhone has its own.
    func listFlows() async throws -> [Components.Schemas.IphoneFlow] {
        try await reading { try await $0.listFlows().ok.body.json }
    }

    /// Reads the events and buttons a flow is built from again, kept in `flowCatalog`.
    func loadFlowCatalog() async throws {
        let events = try await reading { try await $0.getCatalog().ok.body.json }
        let actions = try await reading { try await $0.getActionCatalog().ok.body.json }
        flowCatalog = FlowCatalog(events: events, actions: actions)
    }

    /// Saves a flow under its id (a new one: from its name); the list follows at once.
    func saveFlow(_ flow: Components.Schemas.Flow) async throws -> Components.Schemas.Flow {
        let saved = try await requiredClient().saveFlow(path: .init(id: flow.id), body: .json(flow)).ok.body.json
        flows = flows.map { FlowEditing.keeping(saved, in: $0) }
        Task { await loadPreferences() }
        return saved
    }

    /// Deletes one of this iPhone's flows, a built-in one too; its running activities end.
    func removeFlow(_ id: String) async throws {
        _ = try await requiredClient().removeFlow(path: .init(id: id)).noContent
        flows = flows?.filter { $0.id != id }
        Task { await loadPreferences() }
    }

    /// A built-in flow back to how Quai ships it, also one this iPhone deleted.
    func resetFlow(_ id: String) async throws -> Components.Schemas.Flow {
        let shipped = try await requiredClient().resetFlow(path: .init(id: id)).ok.body.json
        flows = flows.map { FlowEditing.keeping(shipped, in: $0) }
        Task { await loadPreferences() }
        return shipped
    }

    /// Plays the flow's steps on this iPhone: about half a minute.
    func testFlow(_ id: String) async throws {
        _ = try await requiredClient().testFlow(path: .init(id: id)).noContent
    }

    /// This iPhone's preferences (the Home's tiles, its notifications) and its flows; a failure
    /// keeps what was shown. Read with the Home, so Settings shows its Flows at once instead of
    /// an empty list that fills a moment later.
    func loadPreferences() async {
        async let listed = try? await listFlows()
        try? await readPreferences()
        if let read = await listed { flows = read }
    }

    /// Reads this iPhone's preferences again, kept in `devicePreferences`; a save made meanwhile
    /// wins over what was read.
    func readPreferences() async throws {
        let saves = preferencesSaves
        let read = try await preferences()
        guard saves == preferencesSaves else { return }
        homeLayout = HomeLayout(read.homeTiles)
        devicePreferences = read
    }

    // MARK: Activities

    func refresh() async {
        guard session != nil else { return }
        do {
            try await readActivities()
        } catch {
            lastError = error.message(replacing: lastError)
        }
    }

    private func readActivities() async throws {
        let read = try await pendingPlayback.apply(to: reading { try await $0.listActivities().ok.body.json })
        let shown = await Self.shown(read, known: flowSubjects) { try? await self.listFlows() }
        flowSubjects = shown.subjects
        activities = shown.activities
        lastError = nil
        hasAnswered = true
    }

    /// The app is back in front: a search started before it was suspended has had its requests
    /// frozen past their timeout, so the next call starts a new one.
    func didBecomeActive() {
        connecting = nil
    }

    /// A Live Activity button pressed in the app: it shows at once, then the server confirms.
    func perform(_ action: ActivityAction, on activity: RunningActivity) async {
        if action == .playPause {
            pendingPlayback.toggle(activity)
            activities = pendingPlayback.apply(to: activities)
        }
        try? await RemoteControl.perform(key: activity.attributes.key, action: action)
        await refresh()
    }

    /// The activities read, with what their flows follow: both set together, so none shows before
    /// its flow's subject is known.
    static func shown(
        _ activities: [RunningActivity],
        known: [String: Components.Schemas.FlowSubject],
        load: () async -> [Components.Schemas.IphoneFlow]?
    ) async -> (activities: [RunningActivity], subjects: [String: Components.Schemas.FlowSubject]) {
        await (activities, subjects(for: activities, known: known, load: load))
    }

    /// What each flow follows, by flow id: read again when an activity's flow is new (a new custom
    /// one, or the first refresh). A failed read keeps what was known.
    static func subjects(
        for activities: [RunningActivity],
        known: [String: Components.Schemas.FlowSubject],
        load: () async -> [Components.Schemas.IphoneFlow]?
    ) async -> [String: Components.Schemas.FlowSubject] {
        guard activities.contains(where: { known[$0.attributes.flowId] == nil }), let all = await load() else { return known }
        return Dictionary(all.map { ($0.id, $0.subject) }, uniquingKeysWith: { first, _ in first })
    }

    // MARK: Tabs

    /// Reads again what a tab shows, each time it opens and each time the app comes back to the
    /// front on it: a status changed elsewhere shows without pulling. The reads run together;
    /// `now` (a pull) has the worked-out lists worked out again.
    func reload(_ tab: AppTab, now: Bool = false) async {
        guard session != nil else { return }
        await withDiscardingTaskGroup { group in
            for read in tab.reads {
                group.addTask { await self.load(read, now: now) }
            }
        }
    }

    private func load(_ read: TabRead, now: Bool) async {
        switch read {
        case .fixes: await loadFixes(now: now)
        case .homeTiles: await loadPreferences()
        case .requests: await loadRequests(now: now)
        case .suggestions: await loadSuggestions(now: now)
        case .upcoming: await loadUpcoming(now: now)
        case .library: await loadLibrary()
        case .journal: await loadJournal()
        case .services: await loadServices()
        case .trackers: await loadTrackersTile()
        case .seedingOnly: await loadSeedingOnly()
        }
    }

    /// A read that hasn't answered yet: no value, no failure of its own, and the server not out of
    /// reach (that is an answer too: the dot says it), so its screen still shows it loading.
    func awaits(_ value: Any?, failure: String?) -> Bool {
        Self.awaits(hasValue: value != nil, failure: failure, serverError: lastError)
    }

    static func awaits(hasValue: Bool, failure: String?, serverError: String?) -> Bool {
        !hasValue && failure == nil && serverError == nil
    }

    // MARK: Library

    func loadLibrary() async {
        await read(\.library, failure: \.libraryError) { try await $0.getLibrary().ok.body.json }
    }

    /// A title's page beyond its library row: a movie's file, a series' seasons. Read each time it opens.
    func titleDetail(_ item: LibraryItem) async throws -> Components.Schemas.TitleDetail {
        try await reading { try await $0.getTitle(path: .init(id: item.id)).ok.body.json }
    }

    /// The torrents seeding the files a title has now; nil from a Quai Home before them.
    func titleTorrents(_ item: LibraryItem) async throws -> Components.Schemas.TitleTorrents? {
        do {
            return try await reading { try await $0.getTitleTorrents(path: .init(id: item.id)).ok.body.json }
        } catch ConnectionError.server(404) {
            return nil
        }
    }

    /// A title's subtitles, with those Bazarr keeps beside its files; nil from a home without Bazarr, or
    /// a Quai Home before them.
    func titleSubtitles(_ item: LibraryItem) async throws -> Components.Schemas.TitleSubtitles? {
        do {
            return try await reading { try await $0.getTitleSubtitles(path: .init(id: item.id)).ok.body.json }
        } catch ConnectionError.server(404) {
            return nil
        }
    }

    /// Search subtitles: Bazarr looks for those a movie, or one season (its id), misses.
    func searchSubtitles(_ id: String) async throws {
        _ = try await requiredClient().searchTitleSubtitles(path: .init(id: id)).noContent
    }

    /// Search now: Radarr or Sonarr looks for what the title, or one season (its id), misses.
    func searchNow(_ id: String) async throws {
        _ = try await requiredClient().searchTitle(path: .init(id: id)).noContent
    }

    /// An interactive search for what a title's page offers it for: the movie, a season or an episode, by its library id.
    func interactiveSearch(_ id: String, title: String, in item: LibraryItem) -> InteractiveSearch {
        InteractiveSearch(id: id, title: title, serviceName: item.serviceName, search: {
            try await self.requiredClient().searchTitleReleases(path: .init(id: id)).ok.body.json
        }, grab: { release in
            _ = try await self.requiredClient().grabTitleRelease(path: .init(id: id), body: .json(release.grab)).noContent
            // Its No source is gone from the list.
            await self.loadFixes()
        })
    }

    // MARK: To fix

    /// The To fix list, as Quai Home last worked it out (every 2 minutes, and after each action);
    /// `now` (a pull) has it worked out again, every service read anew.
    func loadFixes(now: Bool = false) async {
        await read(\.fixes, failure: \.fixesError) {
            try await $0.listFixes(query: .init(read: now ? .now : nil, unavailable: .since, library: .id)).ok.body.json
        }
    }

    /// Reads the kinds the home watches again, kept in `fixSettings`; a save made meanwhile wins.
    func loadFixSettings() async throws {
        let saves = fixSettingsSaves
        let read = try await reading { try await $0.getFixSettings().ok.body.json }
        if saves == fixSettingsSaves { fixSettings = read }
    }

    /// Saves the kinds the home watches, for every iPhone: shown at once, the To fix list read again after.
    func saveFixSettings(_ settings: Components.Schemas.FixSettings) async throws {
        fixSettings = settings
        fixSettingsSaves += 1
        _ = try await requiredClient().saveFixSettings(body: .json(settings)).ok
        await loadFixes()
    }

    /// Takes the download out of the queue and the download client; `blocklist` also bans the release.
    func removeDownload(_ fix: Components.Schemas.Fix, blocklist: Bool) async throws {
        _ = try await requiredClient().removeDownload(path: .init(id: fix.id), body: .json(.init(blocklist: blocklist))).noContent
        await didFix(fix)
    }

    /// What Import anyway would import: the files, why they were refused, the episodes to choose from.
    func importPreview(_ fix: Components.Schemas.Fix) async throws -> Components.Schemas.ImportPreview {
        try await requiredClient().previewImport(path: .init(id: fix.id)).ok.body.json
    }

    /// Imports the download's files as matched, or as the episodes chosen (file → episode ids).
    func importDownload(_ fix: Components.Schemas.Fix, episodes: [String: Int]) async throws {
        let assignments = episodes.map { Components.Schemas.EpisodeAssignment(file: $0.key, episodeIds: [$0.value]) }
        _ = try await requiredClient().importDownload(path: .init(id: fix.id), body: .json(.init(assignments: assignments))).noContent
        await didFix(fix)
    }

    /// Protects the title in Reclaimerr, or spares the download in Cleanuparr's queue cleaner, for good.
    func keep(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().keepTitle(path: .init(id: fix.id)).noContent
        await didFix(fix)
    }

    /// Monitors the movie, or the series' seasons chosen, and searches for them.
    func monitor(_ fix: Components.Schemas.Fix, seasons: [Int]?) async throws {
        _ = try await requiredClient().monitorTitle(path: .init(id: fix.id), body: .json(.init(seasons: seasons))).noContent
        await didFix(fix)
    }

    /// Deletes the movie or the series from Radarr or Sonarr; its files stay on disk. For a home whose Quai
    /// doesn't give the fix its library id.
    func deleteTitle(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().deleteTitle(path: .init(id: fix.id)).noContent
        await didFix(fix)
    }

    /// Lets the deletion or the removal happen, or the movie stay not monitored: Quai stops showing it.
    func letGo(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().letGoFix(path: .init(id: fix.id)).noContent
        await didFix(fix)
    }

    /// Low ratio: disables the tracker's indexer in Prowlarr; the Trackers tile shows it disabled.
    func disable(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().disableTracker(path: .init(id: fix.id)).noContent
        await didFix(fix)
        await loadTrackersTile()
    }

    /// Ratio back: enables the tracker's indexer in Prowlarr again.
    func enable(_ fix: Components.Schemas.Fix) async throws {
        _ = try await requiredClient().enableTracker(path: .init(id: fix.id)).noContent
        await didFix(fix)
        await loadTrackersTile()
    }

    /// Hides the fix until a release is grabbed (`days` nil), or for some days.
    func ignoreAndWait(_ fix: Components.Schemas.Fix, days: Int?) async throws {
        _ = try await requiredClient().ignoreAndWaitFix(path: .init(id: fix.id), body: .json(.init(days: days))).noContent
        await didFix(fix)
    }

    /// An interactive search for what a No source fix misses.
    func interactiveSearch(for fix: Components.Schemas.Fix) -> InteractiveSearch {
        InteractiveSearch(id: fix.id, title: fix.title, serviceName: fix.serviceName, search: {
            try await self.requiredClient().searchReleases(path: .init(id: fix.id)).ok.body.json
        }, grab: { release in
            _ = try await self.requiredClient().grabRelease(path: .init(id: fix.id), body: .json(release.grab)).noContent
            await self.didFix(fix)
        })
    }

    // MARK: Upcoming

    /// What comes and goes; what goes is the To fix list's. `now` (a pull) reads every service again.
    func loadUpcoming(now: Bool = false) async {
        await read(\.upcoming, failure: \.upcomingError) {
            try await $0.getUpcoming(query: .init(read: now ? .now : nil, unavailable: .since)).ok.body.json
        }
    }

    // MARK: Storage

    /// The Storage screen's disks over a period: shown until the next period's answer replaces them.
    /// The Home's tile follows, so it never says another free space than the screen it opens.
    func loadStorage(_ period: StoragePeriod) async {
        await read(\.storage, failure: \.storageError) {
            let storage = try await $0.getStorage(query: .init(period: period.api, marks: .withFreeUpSpace)).ok.body.json
            if let fullest = storage.fullestNow { library?.disk = fullest }
            return storage
        }
    }

    /// The disks over a period, without touching what the Storage screen shows (its All marks).
    func storage(_ period: StoragePeriod) async throws -> Components.Schemas.Storage {
        try await reading { try await $0.getStorage(query: .init(period: period.api, marks: .withFreeUpSpace)).ok.body.json }
    }

    // MARK: Free up space

    /// The titles no longer in the library whose torrents only seed, with their posters and seed
    /// times: the large Storage tile's line, Storage's row and its sheet. Quai Home works the list out every 15 minutes and serves it at once;
    /// `now` (a pull) works it out again.
    func loadSeedingOnly(now: Bool = false) async {
        await read(\.seedingOnly, failure: \.seedingOnlyError) {
            try await $0.getSeedingOnly(query: .init(with: .posters, read: now ? .now : nil, checked: .at, unavailable: .since, seed: .time)).ok.body.json
        }
    }

    /// Takes the titles chosen out of the download client, their files with them; then reads the list again.
    func removeSeedingOnly(_ ids: [String]) async throws -> Components.Schemas.SpaceFreed {
        let freed = try await requiredClient().removeSeedingOnly(body: .json(.init(ids: ids))).ok.body.json
        await loadSeedingOnly()
        return freed
    }

    // MARK: Trackers

    /// The Trackers screen's ratios over a period: shown until the next period's answer replaces them.
    /// An answer for a period no longer asked is dropped, as a cancelled read is.
    func loadTrackers(_ period: StoragePeriod) async {
        trackersPeriod = period
        await read(\.trackers, failure: \.trackersError) {
            let trackers = try await $0.getTrackers(query: .init(period: period.api)).ok.body.json
            if period != trackersPeriod { throw CancellationError() }
            return trackers
        }
    }

    /// After an action on an indexer: the screen over its period, and the tile.
    private func reloadTrackers() async {
        async let screen: Void = loadTrackers(trackersPeriod)
        async let tile: Void = loadTrackersTile()
        _ = await (screen, tile)
    }

    /// Enables a disabled tracker's indexer in Prowlarr, whatever its ratio, then reads the
    /// trackers again and the To fix list (its Ratio back goes).
    func enableIndexer(of tracker: Components.Schemas.TrackerRatio) async throws {
        _ = try await requiredClient().enableTrackerIndexer(path: .init(tracker: tracker.tracker)).noContent
        async let trackers: Void = reloadTrackers()
        async let fixes: Void = loadFixes()
        _ = await (trackers, fixes)
    }

    /// Prowlarr's ids are whole numbers: "7", not "7.0".
    private static func pathId(_ id: Double) -> String { String(Int(id)) }

    /// Enables one of the other indexers in Prowlarr, then reads the trackers again.
    func enable(_ indexer: Components.Schemas.OtherIndexer) async throws {
        _ = try await requiredClient().enableIndexer(path: .init(id: Self.pathId(indexer.id))).noContent
        await reloadTrackers()
    }

    /// Prowlarr tests its indexers again, as on the alerts; throws why when this one still fails. One
    /// that passes is no longer left out, and its alert goes.
    func testIndexerAgain(_ id: Double) async throws {
        do {
            _ = try await requiredClient().testIndexerAgain(path: .init(id: Self.pathId(id))).noContent
        } catch {
            // Another indexer may have passed: read again, without holding back why this one didn't.
            Task { await reloadTested() }
            throw error
        }
        await reloadTested()
    }

    private func reloadTested() async {
        async let trackers: Void = reloadTrackers()
        async let alerts: Void = loadAlerts()
        _ = await (trackers, alerts)
    }

    /// The Home's tile: the ratios over its week, and every indexer's state.
    func loadTrackersTile() async {
        await read(\.trackersTile, failure: \.trackersTileError) { try await $0.getTrackers(query: .init(period: TrackersTile.period.api)).ok.body.json }
    }

    // MARK: Services

    func loadServices() async {
        await read(\.services, failure: \.servicesError) { try await $0.getServices().ok.body.json }
    }

    // MARK: Alerts

    /// Read with the Home's other tiles; a failure keeps what was shown.
    func loadAlerts() async {
        if let read = try? await requiredClient().listAlerts().ok.body.json { alerts = read }
    }

    /// Reads the home's alert settings again, kept in `alertSettings`; a save made meanwhile wins.
    func loadAlertSettings() async throws {
        let saves = alertSettingsSaves
        let read = try await reading { try await $0.getAlertSettings().ok.body.json }
        if saves == alertSettingsSaves { alertSettings = read }
    }

    /// Saves the home's alert settings, for every iPhone: shown at once, the alerts read again after.
    func saveAlertSettings(_ settings: Components.Schemas.AlertSettings) async throws {
        alertSettings = settings
        alertSettingsSaves += 1
        _ = try await requiredClient().saveAlertSettings(body: .json(settings)).ok
        await loadAlerts()
    }

    /// The *arr tests the indexers (proxies, download clients) its alert is about again; a test that
    /// passes clears an indexer's or a download client's failure, Prowlarr's health check (which
    /// Quai Home then runs) a proxy's, and the alert goes at the next read.
    func testAgain(_ alert: Components.Schemas.ActiveAlert) async throws {
        _ = try await requiredClient().testAlertAgain(path: .init(id: alert.id)).noContent
        await loadAlerts()
    }

    /// Gluetun stops its VPN and starts it again; running, the alert goes at the next read.
    func restartVpn(_ alert: Components.Schemas.ActiveAlert) async throws {
        _ = try await requiredClient().restartVpn(path: .init(id: alert.id)).noContent
        await loadAlerts()
    }

    /// Whether Quai Home reaches this service, as the alerts say; unknown (not read yet, an older
    /// Cloud): yes, so nothing hides by mistake.
    func reaches(_ service: Components.Schemas.Service) -> Bool {
        alerts?.services?.contains(service) ?? true
    }

    /// Whether the home has a download client; false until known.
    var hasDownloadClient: Bool { !downloadClientsReached.isEmpty }

    private var downloadClientsReached: [(Components.Schemas.Service, String)] {
        let names: [(Components.Schemas.Service, String)] = [
            (.qbittorrent, "qBittorrent"), (.transmission, "Transmission"), (.deluge, "Deluge"), (.rtorrent, "rTorrent"),
        ]
        return names.filter { alerts?.services?.contains($0.0) ?? false }
    }

    /// The home's download client, by its name; in general words with several of them (a torrent is in
    /// one, Quai Home knows which) or when not known yet (the alerts not read).
    var downloadClientName: String {
        let reached = downloadClientsReached
        switch reached.count {
        case 0: return "the download client"
        case 1: return reached[0].1
        default: return "their download client"
        }
    }

    // MARK: Journal

    /// The newest page of the journal: what happened to the titles, the requests and the server.
    func loadJournal() async {
        do {
            let page = try await reading { try await $0.listJournal(query: .init(limit: "\(Self.journalPageSize)")).ok.body.json }
            journal = page.entries
            journalHasMore = page.more
            journalError = nil
        } catch {
            didFail(error, \.journalError)
        }
    }

    func loadOlderJournal() async {
        guard journalHasMore, let oldest = journal.last else { return }
        do {
            let page = try await reading { try await $0.listJournal(query: .init(before: oldest.id, limit: "\(Self.journalPageSize)")).ok.body.json }
            journal += page.entries
            journalHasMore = page.more
            journalError = nil
        } catch {
            didFail(error, \.journalError)
        }
    }

    private static let journalPageSize = 40

    /// Sends this iPhone the test notification: Quai Home, Quai Cloud, Apple, then this iPhone. The
    /// notification token goes first, so the test also mends an iPhone whose token never arrived.
    func sendTestNotification() async throws {
        let client = try await requiredClient()
        if let notificationToken {
            _ = try await client.updateDevice(body: .json(.init(notificationToken: notificationToken))).noContent
        }
        _ = try await client.sendTestNotification().noContent
    }

    /// Told each time the app comes to the front: the time zone (the home's evening follows it) and
    /// the notification token, so a send that failed before is made good. Quiet as the Focus filter
    /// is now goes with what is still pending: the filter tells it only when a Focus starts or ends,
    /// and a report lost then would leave the iPhone quiet until the next Focus.
    func reportDevice() async {
        let zone = TimeZone.current.identifier
        let token = notificationToken
        await send { client in
            _ = try await client.updateDevice(body: .json(.init(timeZone: zone, notificationToken: token)))
        }
        if let quiet = await QuietFilter.isQuiet() {
            await PendingReports.report(.quiet(quiet))
        } else {
            await PendingReports.flush()
        }
    }

    // MARK: Requests

    /// The requests waiting, as Quai Home last worked them out (every 2 minutes, and after each
    /// decision); `now` (a pull) has Seerr read anew.
    func loadRequests(now: Bool = false) async {
        await read(\.requests, failure: \.requestsError) {
            try await $0.listRequests(query: .init(read: now ? .now : nil, unavailable: .since)).ok.body.json
        }
    }

    // MARK: For you

    /// The ideas as Quai Home last worked them out (every hour, and after an add): served at once. `now` (a pull)
    /// works them out again.
    func loadSuggestions(now: Bool = false) async {
        await read(\.suggestions, failure: \.suggestionsError) {
            try await $0.listSuggestions(query: .init(read: now ? .now : nil, unavailable: .since)).ok.body.json
        }
    }

    /// Hides an idea for good, on every iPhone of the home: gone from the list at once.
    func hide(_ idea: Components.Schemas.Suggestion) async throws {
        // Gone at once, as the swipe that hid it expects; back with the ideas reread if Quai Home refused.
        suggestions?.items.removeAll { $0.title.id == idea.title.id }
        do {
            _ = try await requiredClient().hideSuggestion(path: .init(id: idea.title.id)).noContent
        } catch {
            await loadSuggestions()
            throw error
        }
        await loadSuggestions()
    }

    /// No idea comes from this title any more, on every iPhone of the home: the ideas, worked out
    /// again without it, read anew.
    func setAside(_ source: Components.Schemas.IdeaSource) async throws {
        _ = try await requiredClient().setAsideIdeaSource(path: .init(id: source.id)).noContent
        await loadSuggestions()
    }

    /// Ideas come from a title set aside again.
    func bringBack(_ source: Components.Schemas.IdeaSource) async throws {
        _ = try await requiredClient().bringBackIdeaSource(path: .init(id: source.id)).noContent
        await loadSuggestions()
    }

    /// Approves the request in Seerr: Radarr or Sonarr take it from there.
    func approve(_ request: Components.Schemas.MediaRequest) async throws {
        _ = try await requiredClient().approveRequest(path: .init(id: String(request.id))).noContent
        await didDecide(request)
    }

    func decline(_ request: Components.Schemas.MediaRequest) async throws {
        _ = try await requiredClient().declineRequest(path: .init(id: String(request.id))).noContent
        await didDecide(request)
    }

    // MARK: Search

    /// The movies and series Radarr and Sonarr find for this text (GLOSSARY: Search).
    func search(_ query: String) async throws -> Components.Schemas.SearchResults {
        try await reading { try await $0.searchTitles(query: .init(query: query)).ok.body.json }
    }

    /// A series' seasons as Seerr lists them, and where each stands, to request some.
    func seasons(of result: Components.Schemas.SearchResult) async throws -> [Components.Schemas.SeasonChoice] {
        let tmdbId = try seerrId(of: result)
        return try await reading { try await $0.listSeasons(path: .init(tmdbId: String(tmdbId))).ok.body.json }.seasons
    }

    /// What adding a title offers: Radarr's or Sonarr's profiles and folders, those it'd be added
    /// with, and a series' seasons as Sonarr lists them.
    func addChoices(of result: Components.Schemas.SearchResult) async throws -> Components.Schemas.AddChoices {
        try await reading {
            try await $0.addChoices(query: .init(
                kind: result.kind,
                tmdbId: result.tmdbId.map(String.init),
                tvdbId: result.tvdbId.map(String.init)
            )).ok.body.json
        }
    }

    /// The TMDB id Seerr names a title by: a series Sonarr links to none can't be requested.
    private func seerrId(of result: Components.Schemas.SearchResult) throws -> Int {
        guard let tmdbId = result.tmdbId else { throw ConnectionError.refused("Seerr can't name \(result.title): add it instead.") }
        return tmdbId
    }

    /// The TMDB id to read a library title's title info with: nil when Quai Home doesn't reach Seerr, or
    /// Radarr or Sonarr doesn't know it.
    func titleInfoId(of item: Components.Schemas.LibraryItem) -> Int? {
        guard reaches(.seerr), let tmdbId = item.tmdbId, tmdbId > 0 else { return nil }
        return tmdbId
    }

    /// What Seerr says of a title (GLOSSARY: title info), with where it streams in the iPhone's region.
    func titleInfo(_ kind: Components.Schemas.TitleKind, tmdbId: Int) async throws -> Components.Schemas.TitleInfo {
        try await reading {
            try await $0.getTitleInfo(
                path: .init(kind: kind, tmdbId: String(tmdbId)),
                query: .init(region: WhereToWatch.region)
            ).ok.body.json
        }
    }

    /// A person's page and filmography.
    func person(_ id: Int) async throws -> Components.Schemas.Person {
        try await reading { try await $0.getPerson(path: .init(id: String(id))).ok.body.json }
    }

    /// Requests a movie, or these seasons of a series, as the Seerr user chosen in Settings.
    func request(_ result: Components.Schemas.SearchResult, seasons: [Int] = []) async throws -> Components.Schemas.RequestCreated {
        let tmdbId = try seerrId(of: result)
        let body = Components.Schemas.CreateRequest(kind: result.kind, tmdbId: tmdbId, seasons: result.kind == .series ? seasons : nil)
        let created = try await requiredClient().createRequest(body: .json(body)).ok.body.json
        // A request left waiting shows in the Home's requests count.
        if created.status == .pending { await loadRequests() }
        return created
    }

    /// Whether this iPhone requests through Seerr, as the user chosen in Settings → Add or request;
    /// otherwise it adds titles straight to Radarr and Sonarr.
    var requestsThroughSeerr: Bool { devicePreferences?.seerrUserId != nil }

    /// The Seerr user this iPhone requests as, by name: nil while it adds directly, or until the
    /// users are read.
    var requesterName: String? {
        guard let id = devicePreferences?.seerrUserId else { return nil }
        return seerrUsers?.items.first { $0.id == id }?.name
    }

    /// Adds a title to Radarr or Sonarr: now (a series: these seasons), for later, or a series for
    /// its next seasons; with the profile and folder chosen, else those of the title last added.
    /// Its library id, to open its page.
    func add(_ result: Components.Schemas.SearchResult, choice: AddChoice) async throws -> String {
        let body = Components.Schemas.AddTitle(
            kind: result.kind,
            tmdbId: result.tmdbId,
            tvdbId: result.tvdbId,
            mode: choice.mode,
            seasons: result.kind == .series && choice.mode == .now ? choice.seasons : nil,
            qualityProfileId: choice.qualityProfileId,
            rootFolderPath: choice.rootFolderPath
        )
        let added = try await requiredClient().addTitle(body: .json(body)).ok.body.json
        await loadLibrary()
        return added.id
    }

    /// Monitor, from a title's page: a not monitored title monitored and searched for.
    func monitor(_ item: LibraryItem) async throws {
        _ = try await requiredClient().monitorLibraryTitle(path: .init(id: item.id)).noContent
        await loadLibrary()
        await loadFixes()
    }

    /// What deleting a title would take, read anew for its confirmation.
    func titleDeletion(_ id: String) async throws -> Components.Schemas.TitleDeletion {
        try await reading { try await $0.getTitleDeletion(path: .init(id: id)).ok.body.json }
    }

    /// Deletes a title with its files, and those torrents; or only its files, kept in Sonarr for its next seasons.
    func deleteTitle(_ id: String, torrents: [String], keepForNextSeasons: Bool) async throws -> Components.Schemas.TitleDeleted {
        let outcome = try await requiredClient()
            .deleteLibraryTitle(path: .init(id: id), body: .json(.init(torrents: torrents, keepForNextSeasons: keepForNextSeasons)))
            .ok.body.json
        await loadLibrary()
        await loadFixes()
        return outcome
    }

    /// Seerr's users, for Settings → Add or request.
    /// Reads the Seerr users again, kept in `seerrUsers`.
    func loadSeerrUsers() async throws {
        seerrUsers = try await reading { try await $0.listSeerrUsers().ok.body.json }
    }

    /// Drops the decided request at once, then reads the list again.
    private func didDecide(_ request: Components.Schemas.MediaRequest) async {
        if let current = requests {
            requests = .init(items: current.items.filter { $0.id != request.id }, status: current.status, unavailableSince: current.unavailableSince)
        }
        await loadRequests()
    }

    /// Drops the fixed problem at once, then reads the list again.
    private func didFix(_ fix: Components.Schemas.Fix) async {
        if let current = fixes {
            fixes = .init(
                items: current.items.filter { $0.id != fix.id },
                hidden: current.hidden,
                unavailable: current.unavailable,
                unavailableSince: current.unavailableSince
            )
        }
        await loadFixes()
    }

    /// A client on the address that answers first. The calls made together (the app coming to the
    /// front starts several) share one search rather than each asking every address.
    private func requiredClient() async throws -> Client {
        guard let session else { throw ConnectionError.unreachable }
        #if DEBUG
        if let readDelay { try await Task.sleep(for: readDelay) }
        #endif
        // swiftlint:disable:next unhandled_throwing_task - its error is thrown by `search.value` below
        let search = connecting ?? Task { try await session.connect() }
        connecting = search
        defer { if connecting == search { connecting = nil } }
        let found: (url: URL, client: Client)
        do {
            found = try await search.value
        } catch {
            if !error.isCancellation { AppLog.error("Quai Cloud not reached: \(error.quaiMessage)", .connection) }
            throw error
        }
        if found.url != serverURL {
            AppLog.info("Reaching Quai Cloud at \(found.url.host() ?? found.url.absoluteString)", .connection)
        }
        serverURL = found.url
        return found.client
    }

    /// The token that lets the server start a Live Activity on this iPhone. Runs as long as the app does.
    func watchPushToStartTokens() async {
        for await data in Activity<QuaiActivityAttributes>.pushToStartTokenUpdates {
            await didReceivePushToStartToken(data.hexString)
        }
    }

    /// Every Quai activity, including the ones the server started remotely, to report it once
    /// swiped away. Their updates come on the channel each started on: nothing to report for them.
    func watchActivities() async {
        for activity in Activity<QuaiActivityAttributes>.activities {
            watch(activity)
        }
        for await activity in Activity<QuaiActivityAttributes>.activityUpdates {
            watch(activity)
        }
    }

    /// The notification token for alerts, each time APNs gives one. A token already known is sent
    /// with the app's report when it comes to the front (`reportDevice`).
    func watchNotificationTokens() async {
        for await hex in AppDelegate.tokens.stream where hex != notificationToken {
            notificationToken = hex
            await send { client in
                _ = try await client.updateDevice(body: .json(.init(notificationToken: hex)))
            }
        }
    }

    private func didReceivePushToStartToken(_ hex: String) async {
        pushToStartToken = hex
        await send { client in
            _ = try await client.updateDevice(body: .json(.init(pushToStartToken: hex)))
        }
    }

    /// Tells the server which activities are still on screen, so it shows again, at their next
    /// change, the ones the user swiped away.
    func reportShownActivities() async {
        let keys = Activity<QuaiActivityAttributes>.activities
            .filter { $0.activityState == .active || $0.activityState == .stale }
            .map(\.attributes.key)
        await send { client in
            _ = try await client.reportShownActivities(body: .json(.init(keys: keys)))
        }
    }

    private func watch(_ activity: Activity<QuaiActivityAttributes>) {
        Task { await reportWhenGone(activity) }
    }

    /// Swiped away (or ended) while the app runs: report it at once.
    private func reportWhenGone(_ activity: Activity<QuaiActivityAttributes>) async {
        for await state in activity.activityStateUpdates where state == .dismissed || state == .ended {
            await reportShownActivities()
            return
        }
    }

    // MARK: Plumbing

    /// Every screen's read follows one rule: what it read and no failure, or why it failed. A cancelled
    /// read (the screen read again, or closed) changes nothing.
    private func read<Value>(
        _ value: ReferenceWritableKeyPath<Connection, Value?>,
        failure: ReferenceWritableKeyPath<Connection, String?>,
        _ call: (Client) async throws -> Value
    ) async {
        do {
            self[keyPath: value] = try await reading(call)
            self[keyPath: failure] = nil
        } catch {
            didFail(error, failure)
        }
    }

    /// A read, tried again when the server was out of reach: a network that blinks (a cell
    /// handover, the app back in front) shows nothing. Reads only: a write sent twice could act twice.
    private func reading<Value>(_ call: (Client) async throws -> Value) async throws -> Value {
        try await Self.retrying(after: Self.retryDelays) {
            try await call(requiredClient())
        } beforeRetry: {
            // Look for the server again: the address that answered may be the one that went away.
            connecting = nil
            retries += 1
        } afterRetry: {
            retries -= 1
        }
    }

    /// 1 s then 3 s: past a cell handover, before the user waits on a spinner.
    private static let retryDelays: [Duration] = [.seconds(1), .seconds(3)]

    /// Runs `attempt` again after each delay while it fails for want of the server; any other
    /// failure, or the last one, is thrown.
    static func retrying<Value>(
        after delays: [Duration],
        _ attempt: () async throws -> Value,
        beforeRetry: () -> Void = {},
        afterRetry: () -> Void = {}
    ) async throws -> Value {
        for delay in delays {
            do {
                return try await attempt()
            } catch let error where error.isConnectionFailure {
                beforeRetry()
                defer { afterRetry() }
                try await Task.sleep(for: delay)
            }
        }
        return try await attempt()
    }

    private func didFail(_ error: any Error, _ failure: ReferenceWritableKeyPath<Connection, String?>) {
        switch ReadFailure(error, shown: self[keyPath: failure]) {
        case let .server(message):
            lastError = message
            self[keyPath: failure] = nil
        case let .screen(message):
            self[keyPath: failure] = message
        }
    }

    private func send(_ call: (Client) async throws -> Void) async {
        guard let client = await authenticatedClient() else { return }
        do {
            try await call(client)
        } catch {
            lastError = error.message(replacing: lastError)
        }
    }

    /// `requiredClient`, for the calls that have nowhere to report a failure but `lastError`.
    private func authenticatedClient() async -> Client? {
        guard session != nil else { return nil }
        return try? await requiredClient()
    }
}

extension Data {
    var hexString: String { map { String(format: "%02x", $0) }.joined() }
}

/// What a tab shows, read each time it opens.
enum TabRead: Equatable {
    case fixes, homeTiles, requests, suggestions, upcoming, library, journal, services, trackers, seedingOnly
}

extension AppTab {
    /// Run together; Settings and Search read on demand.
    var reads: [TabRead] {
        switch self {
        // What only seeds, for the large Storage tile's line: the list Quai Home keeps, served at once.
        case .home: [.fixes, .homeTiles, .requests, .suggestions, .upcoming, .library, .services, .trackers, .seedingOnly]
        case .library: [.library]
        case .activity: [.journal]
        case .settings, .search: []
        }
    }
}

/// Where a failed read is said. The server out of reach shows once, as the server's status (the
/// dot beside each tab's title, Settings), never as a card on each screen: the screen keeps what
/// it shows. Anything else is that screen's own failure.
enum ReadFailure: Equatable {
    case server(String)
    /// Nil keeps nothing; a cancelled read keeps what the screen showed.
    case screen(String?)

    init(_ error: any Error, shown: String?) {
        self = error.isServerFailure ? .server(error.quaiMessage) : .screen(error.message(replacing: shown))
    }
}
