import ActivityKit
import Foundation
import Network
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
        case .connecting: String(localized: "Connecting")
        case .connected: String(localized: "Connected")
        case .unreachable: String(localized: "Not reachable")
        }
    }
}

/// The link between this iPhone and its Quai server: pairing, tokens, and the running activities.
/// Here: its state, pairing, and the plumbing every call goes through. What each screen reads and
/// does is an extension of its own (`Connection+Library.swift`, `Connection+Fixes.swift`…); only they
/// write the state (`scripts/lint.sh`).
@MainActor @Observable
final class Connection {
    private(set) var serverURL: URL?
    var activities: [Components.Schemas.RunningActivity] = []
    /// Everything that plays on the home's media servers, whatever this iPhone's flows follow.
    var playbacks: [Components.Schemas.RunningPlayback] = []
    /// What each flow's activities follow, by flow id: the Home groups activities by it.
    var flowSubjects: [String: Components.Schemas.FlowSubject] = [:]
    /// The last error of the activities' refresh (the Home and Activity tabs show it).
    var lastError: String?
    /// Why the last pairing failed, for the diagnostics of an iPhone not paired yet.
    private(set) var pairingError: String?
    /// Why each read a screen shows couldn't be done, by the value it reads (`failure(of:)`): none while it was.
    private var failures: [PartialKeyPath<Connection>: String] = [:]
    /// The home's movies and series, once loaded.
    var library: Components.Schemas.Library?
    /// The titles whose files arrived lately (GLOSSARY: Downloaded, the tile), once loaded.
    var downloaded: Components.Schemas.Downloaded?
    var fixes: Components.Schemas.Fixes?
    /// Seerr's requests waiting for approval, once loaded.
    var requests: Components.Schemas.MediaRequests?
    /// For you: ideas of titles to add, from the library, once loaded.
    var suggestions: Components.Schemas.Suggestions?
    /// The home's Seerr lists (GLOSSARY: Seerr list), each with its first titles, once loaded.
    var seerrLists: Components.Schemas.SeerrLists? {
        didSet { placeFirstSeerrList() }
    }
    /// The home's collections with a movie missing (GLOSSARY: Collection), once loaded: read only for their tile.
    var collections: Components.Schemas.IncompleteCollections?
    /// The genres of Seerr's Discover page (GLOSSARY: Genre), once loaded.
    var seerrGenresShown: SeerrGenres?
    /// Spotted: what Spotarr found behind the home's Shares, once loaded.
    var spotted: Components.Schemas.Spotted?
    /// What's coming and going, once loaded.
    var upcoming: Components.Schemas.Upcoming?
    /// The media disks over the Storage screen's period, once loaded.
    var storage: Components.Schemas.Storage?
    /// The media disks over the last 7 days, for the Storage tile shown as its trend: read only while that tile is on the Home.
    var storageWeek: Components.Schemas.Storage?
    /// Free up space's titles, those whose torrents only seed, once loaded.
    var seedingOnly: Components.Schemas.SeedingOnly?
    /// The trackers' ratios over the Trackers screen's period, once loaded.
    var trackers: Components.Schemas.Trackers?
    /// The period the Trackers screen asked last: what an action reads again.
    @ObservationIgnored var trackersPeriod = StoragePeriod.month
    /// The trackers and the other indexers, as the Home's Trackers tile reads them: over its week, not the screen's period.
    var trackersTile: Components.Schemas.Trackers?
    /// The Home's tiles as this iPhone ordered and hid them; the app's order until its preferences are read.
    var homeLayout = HomeLayout.standard {
        didSet { placeFirstSeerrList() }
    }

    /// The home's first Seerr list, by its id: the one that takes their place on the Home.
    var firstSeerrList: String? { seerrLists?.items.first?.id }

    /// The Home as it is drawn: `homeLayout` with the home's first Seerr list where their place is
    /// held. Worked out when either changes, not each time a tile asks.
    private(set) var homeShown = HomeLayout.standard

    private func placeFirstSeerrList() {
        let placed = homeLayout.placing(firstSeerrList: firstSeerrList)
        if placed != homeShown { homeShown = placed }
    }
    /// This iPhone's own flows, as last read; nil until read once.
    var flows: [Components.Schemas.Flow]?
    /// This iPhone's preferences as last read (notifications, Home tiles); nil until Quai Home answered once.
    var devicePreferences: Components.Schemas.DevicePreferences?
    /// The events and buttons flows are built from, as last read; nil until read once.
    var flowCatalog: FlowCatalog?
    /// The Seerr users this iPhone can request as, as last read; nil until read once.
    var seerrUsers: Components.Schemas.SeerrUsers?
    /// The viewers this iPhone can follow, as its media servers name them; nil until read once.
    var viewers: [Components.Schemas.Viewer]?
    /// The players a playback flow can follow, as the media servers name them; nil until read once.
    var players: [Components.Schemas.Player]?
    @ObservationIgnored let preferencesSave = SettledSave()
    /// The home's alert settings (which kinds Quai watches, their thresholds), as last read; nil until read once.
    var alertSettings: Components.Schemas.AlertSettings?
    @ObservationIgnored let alertSettingsSave = SettledSave()
    var fixSettings: Components.Schemas.FixSettings?
    @ObservationIgnored let fixSettingsSave = SettledSave()
    /// Whether each service Quai Home reaches answers, once loaded (the Home's Services tile).
    var services: Components.Schemas.ServicesOverview?
    /// The download clients' speeds, followed while the Home is shown (GLOSSARY: Follow).
    var transfers: Components.Schemas.Transfers?
    /// The last read of the transfers answered.
    var transfersAnswered = true
    /// The machine Quai Home runs on, followed while the Home shows its tile (GLOSSARY: Machine).
    var machine: Components.Schemas.Machine?
    /// The last read of the machine answered.
    var machineAnswered = true
    var jobHistory: Components.Schemas.JobHistory?
    /// Transfers' torrents (GLOSSARY: Transfers), as last read.
    var torrents: Components.Schemas.Torrents?
    /// The alerts going on, and the kinds turned on.
    var alerts: Components.Schemas.ActiveAlerts?
    /// The journal, newest first: the first page, then the older ones the Activity tab asked for.
    var journal: [Components.Schemas.JournalEntry] = []
    var journalHasMore = false
    /// What Quai Home said of itself, read through the Cloud: its version, the Cloud's, the update out.
    private(set) var health: Components.Schemas.Health?
    private var session: ServerSession?
    /// Where what this iPhone reads of its home is kept between launches; none while it isn't paired.
    private var lastRead: LastRead? { session.map { LastRead.of(token: $0.token, in: lastReadRoot) } }
    @ObservationIgnored private var lastReadRoot = LastRead.root
    /// A test's client, in place of the one found on the session's addresses.
    @ObservationIgnored private var fixedClient: Client?
    /// What was read since the app launched: what `showLastRead` put on screen wasn't.
    @ObservationIgnored private var readSinceLaunch: Set<PartialKeyPath<Connection>> = []
    /// Once what was last read is on screen, or on its way there.
    @ObservationIgnored private var showing: Task<Void, Never>?
    /// What each value's file holds, as far as this launch knows: shown from it, or written to it.
    @ObservationIgnored private var inFile: [PartialKeyPath<Connection>: AnyHashable] = [:]
    /// What stays on the iPhone between launches, by the name of each value's file: the Home's tiles, so each
    /// waits at its own place, and the library, megabytes the Library tab shows at once. Nothing else: the
    /// Home's tiles fill together once Quai Home answers, and a state shown out of date would be wrong.
    private static let lastReadFiles: [PartialKeyPath<Connection>: String] = [
        \Connection.library: "library",
        \Connection.devicePreferences: "devicePreferences",
    ]
    var pendingPlayback = PendingPlayback()
    /// The server at the address that answers, kept until a call can't reach it, the network changes or
    /// the app comes back in front.
    private let server = KeptSearch<(url: URL, client: Client)>()
    /// Reads waiting to try again: still looking for the server.
    private var retries = 0
    /// Arrives from ActivityKit at any time, before or after pairing.
    var pushToStartToken: String?
    /// The APNs token for notifications, from the last registration: sent at pairing, and again
    /// each time the app comes to the front, so one failed send doesn't leave the iPhone without alerts.
    var notificationToken: String?

    /// How long every read waits before going out (DEBUG only), so the screenshot tests can
    /// photograph the loading states.
    @ObservationIgnored var readDelay: Duration?

    var isPaired: Bool { session != nil }
    /// A refresh of the activities has reached the server since pairing or launch.
    var hasAnswered = false
    /// Where the link to the server stands: what Settings says and the Home's title shows.
    var status: ServerStatus {
        if lastError != nil { return .unreachable }
        if hasAnswered { return .connected }
        return .connecting
    }
    /// Looking for an address that answers, or about to try again.
    var isSearching: Bool { server.isSearching || retries > 0 }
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

    #if DEBUG
    /// A connection already paired, on a client and a folder of its own: a test's.
    init(session: ServerSession, client: Client, lastReadRoot: URL) {
        self.session = session
        serverURL = session.urls.first
        self.lastReadRoot = lastReadRoot
        fixedClient = client
    }
    #endif

    /// At launch: what this iPhone last read of its home, on screen at once, while Quai Home is
    /// asked again. Once per launch, and every read waits for it: a read that began before would
    /// ask for a whole library this iPhone already has, and its answer would be shown over.
    func showLastRead() async {
        if showing == nil { showing = Task { await self.showWhatWasLastRead() } }
        await showing?.value
    }

    /// Read off the main thread: a library runs to megabytes.
    private func showWhatWasLastRead() async {
        guard let lastRead else { return }
        let held = await Task.detached(priority: .userInitiated) { lastRead.lists() }.value
        // Left, or paired with another home, meanwhile: not this home's.
        guard self.lastRead == lastRead else { return }
        show(held.library, as: \.library)
        // Only the Home's tiles: `devicePreferences` stays nil until Quai Home answers, so nothing
        // is saved from what an earlier launch read.
        if devicePreferences == nil, let preferences = held.devicePreferences {
            homeLayout = HomeLayout(preferences.homeTiles)
            inFile[\Connection.devicePreferences] = AnyHashable(preferences)
        }
    }

    private func show<Value: Hashable>(_ held: Value?, as value: ReferenceWritableKeyPath<Connection, Value?>) {
        guard let held, self[keyPath: value] == nil else { return }
        self[keyPath: value] = held
        inFile[value] = AnyHashable(held)
    }

    /// Whether Quai Home answered this value since the app launched: a screen that reads something
    /// once reads it then, even when the last launch's is on screen.
    func isRead(_ value: PartialKeyPath<Connection>) -> Bool { readSinceLaunch.contains(value) }

    /// Whether this iPhone knows its Home's tiles: read from Quai Home, or kept from an earlier launch.
    var knowsHomeTiles: Bool { devicePreferences != nil || inFile[\Connection.devicePreferences] != nil }

    /// Writes what Quai Home just answered for the next launch, when it is one of the values that
    /// stay and isn't what its file already holds (a library that hasn't changed, a poll). Compared
    /// with the file, not with the screen: the screen may be ahead (a request just decided).
    func remember(_ read: some Hashable & Encodable, of value: PartialKeyPath<Connection>) {
        guard let lastRead, let name = Self.lastReadFiles[value] else { return }
        let answer = AnyHashable(read)
        guard inFile[value] != answer else { return }
        inFile[value] = answer
        lastRead.keep(read, named: name)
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
            language: BearerMiddleware.language,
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
        server.forget()
        lastError = nil
        await refresh()
    }

    /// Typed in Settings → Connection, for a proxy set up after pairing. Saved in the Keychain.
    func setAccessHeaders(_ headers: [AccessHeader]) async {
        guard var session else { return }
        session.accessHeaders = headers
        session.save()
        self.session = session
        server.forget()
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
        LastRead.clear(lastReadRoot)
        UserDefaults.standard.removeObject(forKey: HomeShown.storageKey)
        readSinceLaunch = []
        inFile = [:]
        session = nil
        server.forget()
        serverURL = nil
        lastError = nil
        pairingError = nil
        hasAnswered = false
        activities = []
        playbacks = []
        flowSubjects = [:]
        failures = [:]
        library = nil
        downloaded = nil
        fixes = nil
        requests = nil
        suggestions = nil
        seerrLists = nil
        collections = nil
        seerrGenresShown = nil
        spotted = nil
        upcoming = nil
        storage = nil
        storageWeek = nil
        seedingOnly = nil
        trackers = nil
        trackersTile = nil
        services = nil
        transfers = nil
        transfersAnswered = true
        machine = nil
        machineAnswered = true
        jobHistory = nil
        torrents = nil
        alerts = nil
        homeLayout = .standard
        flows = nil
        devicePreferences = nil
        flowCatalog = nil
        seerrUsers = nil
        viewers = nil
        players = nil
        alertSettings = nil
        fixSettings = nil
        journal = []
        journalHasMore = false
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

    /// The app is back in front: the iPhone may be elsewhere, and a search started before it was
    /// suspended has had its requests frozen past their timeout. The next call searches anew.
    func didBecomeActive() {
        server.forget()
    }

    /// Searches again each time the network changes (home's Wi-Fi left for mobile data, a VPN turned
    /// on): the address kept may no longer be reached, and would only fail at its timeout.
    func watchNetwork() async {
        var isFirst = true
        for await _ in NWPathMonitor() {
            // The first one is the network as it is, not a change.
            if !isFirst { server.forget() }
            isFirst = false
        }
    }

    // MARK: Plumbing, for the extensions in Connection+*.swift

    /// A client on the address that answers first, the same until it no longer does.
    func requiredClient() async throws -> Client {
        guard let session else { throw ConnectionError.unreachable }
        if let fixedClient { return fixedClient }
        #if DEBUG
        if let readDelay { try await Task.sleep(for: readDelay) }
        #endif
        let found: (url: URL, client: Client)
        do {
            found = try await server.value { [server] in
                try await session.connect(lost: { [weak server] in server?.forget() })
            }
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

    /// Every screen's read follows one rule: what it read and no failure, or why it failed. A cancelled
    /// read (the screen read again, or closed) changes nothing.
    func read<Value>(
        _ value: ReferenceWritableKeyPath<Connection, Value?>,
        _ call: (Client) async throws -> Value
    ) async {
        await showLastRead()
        let home = lastRead
        do {
            let read = try await reading(call)
            // A read may finish after leaving this home. Neither show nor keep it for the next one.
            guard home == lastRead else { return }
            self[keyPath: value] = read
            didRead(value)
            if let answer = read as? any Hashable & Encodable { remember(answer, of: value) }
        } catch {
            guard home == lastRead else { return }
            didFail(error, value)
        }
    }

    /// A read, tried again when the server was out of reach: a network that blinks (a cell
    /// handover, the app back in front) shows nothing. Reads only: a write sent twice could act twice.
    func reading<Value>(_ call: (Client) async throws -> Value) async throws -> Value {
        try await Self.retrying(after: Self.retryDelays) {
            try await call(requiredClient())
        } beforeRetry: {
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

    /// Why a value couldn't be read, for its screen; nil once it was, or while the server is out of reach.
    func failure(of value: PartialKeyPath<Connection>) -> String? { failures[value] }

    func didRead(_ value: PartialKeyPath<Connection>) {
        readSinceLaunch.insert(value)
        say(nil, of: value)
    }

    func didFail(_ error: any Error, _ value: PartialKeyPath<Connection>) {
        switch ReadFailure(error, shown: failure(of: value)) {
        case let .server(message):
            lastError = message
            say(nil, of: value)
        case let .screen(message):
            say(message, of: value)
        }
    }

    /// Written only when it changes: every screen that shows a failure is drawn again.
    private func say(_ failure: String?, of value: PartialKeyPath<Connection>) {
        if failures[value] != failure { failures[value] = failure }
    }

    func send(_ call: (Client) async throws -> Void) async {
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
