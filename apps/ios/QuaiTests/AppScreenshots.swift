import SwiftUI
import Testing
import UIKit
import WidgetKit
@testable import Quai

/// Outside the suite: its `@Suite` attribute can't refer to the suite's own members.
private let previewURL = ProcessInfo.processInfo.environment["QUAI_PREVIEW_URL"].flatMap(URL.init(string:))

/// Whether this run takes every screenshot, not the main screens only.
private let everyScreen = ProcessInfo.processInfo.environment["QUAI_SCREENSHOTS"] == "every"

/// The app paired to the preview server (`pnpm --filter @quai/cloud preview`: the real Quai Cloud
/// and a fake Quai Home answering from the recorded fixtures), photographed screen by screen.
/// The views are hosted in a window of the test host: no UI automation, no app launch per screen.
///
/// `QUAI_PREVIEW_URL` is where the preview server listens (the suite is off without it);
/// `QUAI_SCREENSHOTS_DIR`, a folder of the Mac the PNGs are written to. From xcodebuild, pass them
/// as `TEST_RUNNER_QUAI_PREVIEW_URL` and `TEST_RUNNER_QUAI_SCREENSHOTS_DIR`.
///
/// A run takes the main screens, one picture each, and every test that checks what the app does.
/// With `QUAI_SCREENSHOTS=every`, also their other states (light, scrolled, the other layouts, the
/// pages behind): 63 pictures, four times the wait. The CI passes it on a run started by hand
/// (Actions → ci → Run workflow, on the branch), the one to take the store's and the site's screens from.
@MainActor
@Suite(.serialized, .enabled(if: previewURL != nil, "needs the preview server"))
struct AppScreenshots {
    /// The first screen of an iPhone not paired yet: it says the app needs a Quai Home, and where to get one.
    @Test func pairing() async throws {
        let connection = Connection()
        connection.disconnect()
        let window = try Self.show(PairingView(link: .constant(nil)).preferredColorScheme(.dark), connection)
        try await Self.settle()
        Self.screenshot(window, "00-pairing")
    }

    /// The same first screen on an iPhone set to light.
    @Test(.enabled(if: everyScreen, "not a main screen")) func pairingLight() async throws {
        let connection = Connection()
        connection.disconnect()
        let window = try Self.show(PairingView(link: .constant(nil)), connection, style: .light)
        try await Self.settle()
        Self.screenshot(window, "00-pairing-light")
    }

    /// A pairing that failed says which Quai Cloud was asked, with Get help under it.
    @Test(.enabled(if: everyScreen, "not a main screen")) func pairingFailed() async throws {
        let base = try #require(previewURL)
        for (name, address) in try [("unknown-code", base), ("local-address", #require(URL(string: "http://quai.lan:3078")))] {
            let connection = Connection()
            connection.disconnect()
            let link = PairingLink(code: "WRONG123", serverURLs: [address])
            let window = try Self.show(PairingView(link: .constant(link)).preferredColorScheme(.dark), connection)
            try await Self.until("the pairing's failure") { connection.pairingError != nil }
            try await Self.settle()
            Self.screenshot(window, "00-pairing-\(name)")
        }
    }

    @Test(.enabled(if: everyScreen, "not a main screen")) func homeLoading() async throws {
        let connection = try await Self.pairedConnection()
        // Long enough for the Home to show its skeleton before any read answers.
        connection.readDelay = .seconds(30)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.settle(1)
        Self.screenshot(window, "00-home-loading")
    }

    @Test func home() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        // The alerts too: the Home counts read them in their own loop.
        // The first reads of the preview server, cold on a runner still busy with the build: slow.
        // What Spotarr found too, for the Spotted tile.
        try await Self.until("the Home's tiles and counts", timeout: .seconds(60)) {
            connection.fixes != nil && connection.requests != nil && connection.upcoming != nil && connection.alerts != nil
                && connection.spotted != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home")
    }

    /// iOS opens the app inactive, then active: on the Home, each of its tiles' reads goes once,
    /// not once as the tab opens and again as the app comes to the front.
    @Test func homeReadsOnceAtLaunch() async throws {
        let connection = try await Self.pairedConnection()
        let launch = LaunchPhase()
        _ = try Self.show(Launching(launch: launch) { RootView(pendingLink: .constant(nil), tab: .home) }, connection)
        try await Self.settle(1)
        launch.phase = .active
        try await Self.until("the Home's tiles") {
            connection.fixes != nil && connection.requests != nil && connection.upcoming != nil && connection.library != nil
                && connection.trackersTile != nil && connection.services != nil && connection.spotted != nil
        }
        try await Self.settle()
        let asked = try await Self.requests(of: connection)
        let reads = [
            "/api/fixes", "/api/devices/me/preferences", "/api/requests", "/api/seerr-lists", "/api/seerr-genres/shown", "/api/upcoming",
            "/api/library", "/api/library/downloaded", "/api/services", "/api/trackers", "/api/storage/seeding-only",
            "/api/spotted",
        ]
        for path in reads {
            #expect(asked["GET \(path)"] == 1, "GET \(path) went \(asked["GET \(path)"] ?? 0) times")
        }
    }

    /// The Home on an iPhone set to light: the same palette, its light values.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeLight() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection, style: .light)
        try await Self.until("the Home's tiles and counts", timeout: .seconds(60)) {
            connection.fixes != nil && connection.requests != nil && connection.upcoming != nil && connection.alerts != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-light")
    }

    @Test(.enabled(if: everyScreen, "not a main screen")) func upcomingLight() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(NavigationStack { UpcomingView() }.tint(.quaiAccent), connection, style: .light)
        try await Self.until("what's coming and going") { connection.upcoming != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-upcoming-light")
    }

    /// Requests: those waiting, and under them one approved on the screen, with Open.
    @Test(.enabled(if: everyScreen, "not a main screen")) func requestsApproved() async throws {
        let connection = try await Self.pairedConnection()
        let approved = MediaRequest(id: 0, kind: .series, title: "The Quiet Station", year: 2024, requester: "Julie", seasons: [1], is4k: false)
        let window = try Self.show(NavigationStack { RequestsView(approved: [approved]) }.tint(.quaiAccent), connection)
        try await Self.until("the requests waiting") { connection.requests != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-requests-approved")
    }

    /// For you: the ideas from the titles the demo home added last.
    @Test(.enabled(if: everyScreen, "not a main screen")) func forYou() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(NavigationStack { ForYouView() }.tint(.quaiAccent), connection)
        try await Self.until("the ideas") { connection.suggestions != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-for-you")
    }

    /// Spotted: what the demo home's Spotarr found, then a Share's page.
    @Test(.enabled(if: everyScreen, "not a main screen")) func spotted() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(NavigationStack { SpottedView() }.tint(.quaiAccent), connection)
        try await Self.until("what was spotted") { connection.spotted != nil }
        try await Self.settle()
        Self.screenshot(window, "08-spotted")

        let page = try Self.show(ShareView(id: "shr_demo-5", source: "instagram.com").tint(.quaiAccent), connection)
        try await Self.settle(3)
        Self.screenshot(page, "08-spotted-share")
    }

    /// Quai's share sheet over the app that shared: a link being identified, then its titles.
    @Test func shareSheet() async throws {
        let connection = try await Self.pairedConnection()
        await connection.loadSpotted()
        let titles = try #require(connection.spotted).items.prefix(3).map(\.title)
        let link = try #require(URL(string: "https://www.instagram.com/reel/DQx7paperc0mets/"))
        let page = ShareLink.url(id: "shr_demo-5", source: "instagram.com")
        for (name, shown) in [("identifying", SpottedSheet.identifying), ("titles", .titles(titles))] {
            let sheet = ShareSheetFrame(name: "Spotted", done: {}, content: {
                SpottedSheetContent(link: link, shown: shown, page: page, requests: false, open: { _ in })
            })
            let window = try Self.show(sheet.background(Palette.stalled).tint(.quaiAccent), connection)
            try await Self.settle(3)
            Self.screenshot(window, "09-share-sheet-\(name)")
        }
    }

    /// The Widgets on what the preview server answers, in iOS's sizes: the Home Screen's, then the Lock Screen's.
    @Test func widgets() async throws {
        let connection = try await Self.pairedConnection()
        let client = try await connection.requiredClient()
        func read<Answer: HomeWidgetAnswer>(_: Answer.Type) async throws -> WidgetContent<Answer> {
            try await .read(Answer.ask(client), offlineSince: nil)
        }
        let shown = try await WidgetSheet.Shown(
            upcoming: read(Components.Schemas.Upcoming.self), requests: read(Components.Schemas.MediaRequests.self),
            storage: read(Components.Schemas.Storage.self), counts: read(WidgetCounts.self)
        )
        for (name, style) in [("dark", UIUserInterfaceStyle.dark), ("light", .light)] {
            for page in WidgetSheet.Page.allCases {
                let window = try Self.show(WidgetSheet(shown: shown, page: page), connection, style: style)
                try await Self.settle(1)
                Self.screenshot(window, "10-widgets-\(page.rawValue)-\(name)")
            }
        }
    }

    /// The Spotted tile on the Home, small then large, with Added to library beside it.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeSpotted() async throws {
        let connection = try await Self.pairedConnection()
        for (name, small) in [("small", [HomeTile.spotted, .addedToLibrary]), ("large", [])] {
            var preferences = try await connection.preferences()
            preferences.homeTiles = HomeLayout(order: [.spotted, .addedToLibrary], hidden: [], small: Set(small)).preferences
            try await connection.save(preferences)
            let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
            try await Self.until("what was spotted and the library", timeout: .seconds(60)) {
                connection.spotted != nil && connection.library != nil && connection.upcoming != nil
                    && connection.fixes != nil && connection.requests != nil
            }
            try await Self.settle()
            Self.screenshot(window, "01-home-spotted-\(name)")
        }
    }

    /// The Spotted tile as its Latest view: the last title in full, the four before it under.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeSpottedLatest() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout(order: [.spottedLatest, .spotted], hidden: [], small: []).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("what was spotted and the library", timeout: .seconds(60)) {
            connection.spotted != nil && connection.library != nil && connection.upcoming != nil
                && connection.fixes != nil && connection.requests != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-spotted-latest")
    }

    /// The Home scrolled to its end: the Added to library and Wanted tiles, the disk, the services and the trackers.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeBottom() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("the Home's tiles, the library and the trackers") {
            connection.fixes != nil && connection.requests != nil && connection.upcoming != nil && connection.library != nil
                && connection.trackersTile != nil
        }
        try await Self.settle()
        // Nothing to scroll when the Home fits the screen: the tiles are already in view.
        if let scroll = Self.scrollView(in: window) {
            let bottom = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
            scroll.setContentOffset(CGPoint(x: 0, y: bottom), animated: false)
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-bottom")
    }

    /// The Home arranged with small tiles: Upcoming and Storage side by side, Services large,
    /// Trackers small alone on its half before the large Wanted, Added to library large.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeSmallTiles() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout(
            order: [.upcoming, .storage, .services, .trackers, .wanted, .addedToLibrary],
            hidden: [],
            small: [.upcoming, .storage, .trackers]
        ).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("the Home's tiles, the library and the trackers") {
            connection.upcoming != nil && connection.library != nil && connection.trackersTile != nil && connection.services != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-small")
        if let scroll = Self.scrollView(in: window) {
            let bottom = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
            scroll.setContentOffset(CGPoint(x: 0, y: max(0, bottom)), animated: false)
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-small-bottom")
    }

    /// The Home as a home arranges it, Services and Trackers side by side first: the site's
    /// (apps/site/public/screens, 858 wide, with the Library, a series' page, Delete, Upcoming and Services).
    /// The App Store's (apps/ios/AppStore/screens) are main screens: 01-home-store, 01-home-to-fix, 01-home-upcoming,
    /// 01-home-services, 02-library, 07-search-lists and 10-widgets-medium-dark.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeArranged() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout(
            order: [.services, .trackers, .storage, .upcoming, .addedToLibrary, .wanted],
            hidden: [],
            small: [.services, .trackers, .addedToLibrary, .wanted]
        ).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("the Home's tiles, the library and the trackers", timeout: .seconds(60)) {
            connection.upcoming != nil && connection.library != nil && connection.trackersTile != nil
                && connection.services != nil && connection.fixes != nil && connection.requests != nil && connection.alerts != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-arranged")
    }

    /// The Home being arranged: wobbling tiles with their corner buttons, Done, and Trackers hidden.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeEditing() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout.standard.hiding(.trackers).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home, editsHome: true), connection)
        try await Self.until("the Home's tiles and the library") {
            connection.upcoming != nil && connection.library != nil && connection.services != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-editing")
    }

    /// The Home with two boards: their dots at its foot, over the tabs, the Screens menu beside the title.
    @Test func homeTwoBoards() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout.standard.moving(.storage, toBoard: 1).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("the Home's tiles and the library") {
            connection.upcoming != nil && connection.library != nil && connection.services != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-two-boards")
    }

    /// The Home with a service tile for each service of the home, two in a row: each in its service's
    /// color, with its version, its figure and its lines.
    @Test func homeServiceTiles() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout(
            order: [.radarr, .sonarr, .prowlarr, .qbittorrent, .jellyfin, .seerr, .reclaimerr, .cleanuparr],
            hidden: [],
            small: []
        ).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("the services") { connection.services != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-service-tiles")
    }

    /// Service tiles of a large home, and of services that say little: counts in the thousands and
    /// past 100,000 beside what they count, a service down, one that says nothing of itself, a VPN.
    @Test(.enabled(if: everyScreen, "not a main screen")) func serviceTilesOfALargeHome() async throws {
        typealias Figure = Components.Schemas.ServiceFigure
        func state(_ service: Components.Schemas.Service, answers: Bool = true, version: String? = nil, _ figures: [Figure]) -> ServiceState {
            .init(service: service, answers: answers, version: version, figures: figures, notAnsweringSince: answers ? nil : 1_797_000_000_000)
        }
        let items = [
            state(.qbittorrent, version: "5.1.2", [.init(what: "torrents", count: 1248), .init(what: "seeding", count: 1190), .init(what: "size", bytes: 18_400_000_000_000)]),
            state(.radarr, version: "6.0.4.10291", [.init(what: "movies", count: 12_480), .init(what: "wanted", count: 1112), .init(what: "size", bytes: 42_000_000_000_000)]),
            state(.plex, version: "1.42.2.10156", [.init(what: "movies", count: 128_400), .init(what: "series", count: 9320), .init(what: "episodes", count: 412_000)]),
            state(.bazarr, version: "1.5.2", [.init(what: "subtitlesMissing", count: 3204), .init(what: "episodes", count: 2890), .init(what: "movies", count: 314)]),
            state(.cleanuparr, [.init(what: "struck", count: 136), .init(what: "nextRun", at: 1_797_000_000_000)]),
            state(.seerr, version: "3.0.1", [.init(what: "toAnswer", count: 1024), .init(what: "approved", count: 31_400), .init(what: "available", count: 28_700)]),
            state(.sonarr, answers: false, version: "4.0.16.2944", []),
            state(.silo, []),
            ServiceState(service: .qbittorrent, instance: .init(id: "qbittorrent-2", name: "Seedbox"), answers: true, version: "5.1.2", figures: [.init(what: "torrents", count: 412), .init(what: "seeding", count: 409)]),
        ]
        let vpn = Components.Schemas.VpnState(status: "running", up: true, place: "Amsterdam, Netherlands", address: "185.107.56.20", forwardedPort: 51_413)
        let tiles = ScrollView {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())], spacing: 12) {
                ForEach(items) { ServiceTile(item: $0, vpn: nil) }
                ServiceTile(item: state(.gluetun, []), vpn: vpn)
            }
            .padding()
        }
        let window = try Self.show(tiles.preferredColorScheme(.dark), Connection())
        try await Self.settle()
        Self.screenshot(window, "06-service-tiles-large-home")
    }

    /// Processing can be all that remains once the queue is empty.
    @Test(.enabled(if: everyScreen, "not a main screen")) func usenetProcessing() async throws {
        let connection = Connection()
        let sab = ServiceState(service: .sabnzbd, answers: true)
        let nzb = ServiceState(service: .nzbget, answers: true)
        let active = Torrent(hash: "one", name: "Northern Lights", client: .sabnzbd, state: .downloading, progress: 0.62, sizeBytes: 4_000_000_000, down: 12_000_000, up: 0, remainingSeconds: 127, ratio: 0, removable: true)
        let queued = Torrent(hash: "two", name: "The Glass Coast", client: .sabnzbd, state: .downloading, progress: 0, sizeBytes: 2_000_000_000, down: 0, up: 0, ratio: 0, removable: true, jobStage: .queued)
        let moving = Torrent(hash: "three", name: "Open Skies", client: .sabnzbd, state: .downloading, progress: 1, sizeBytes: 800_000_000, down: 0, up: 0, ratio: 0, removable: false, jobStage: .moving)
        let unpacking = Torrent(hash: "four", name: "Silver Valley", client: .nzbget, state: .downloading, progress: 1, sizeBytes: 7_200_000_000, down: 0, up: 0, ratio: 0, removable: false, jobStage: .unpacking, stageProgress: 0.78)
        for (name, jobs) in [("queue", [active, queued, unpacking]), ("only", [moving])] {
            connection.services = .init(items: jobs.count == 1 ? [sab] : [sab, nzb])
            connection.torrents = .init(torrents: jobs, unavailable: [])
            let screen = NavigationStack { TransfersView() }.tint(.quaiAccent).environment(\.scenePhase, .inactive)
            let window = try Self.show(screen, connection)
            try await Self.settle()
            Self.screenshot(window, "processing-\(name)")
        }
    }

    /// The Machine tile (GLOSSARY), small beside Transfers, then large, with all its measures.
    @Test func homeMachine() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        for (size, name) in [(TileSize.small, "small"), (.large, "large")] {
            let small: Set<HomeTile> = [.transfers]
            let order: [HomeTile] = [.machine, .transfers]
            preferences.homeTiles = HomeLayout(
                order: order, hidden: Set(HomeTile.kinds).subtracting(order), small: size == .small ? small.union([.machine]) : small
            ).preferences
            try await connection.save(preferences)
            let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
            try await Self.until("the machine and the transfers") { connection.machine?.now != nil && connection.transfers != nil }
            try await Self.settle()
            Self.screenshot(window, "01-home-machine-\(name)")
        }
        #expect(connection.machine?.now?.temperature != nil)
        // A read left halfway, as when the Home is left, isn't one that failed.
        connection.machineAnswered = true
        let left = Task { await connection.loadMachine() }
        left.cancel()
        await left.value
        #expect(connection.machineAnswered)
        connection.transfersAnswered = true
        let leftBoth = Task { for read in connection.reads(of: FollowedTiles(transfers: true, machine: true)) { await read() } }
        leftBoth.cancel()
        await leftBoth.value
        #expect(connection.transfersAnswered && connection.machineAnswered)
        #expect(connection.reads(of: FollowedTiles(transfers: false, machine: true)).count == 1)
    }

    /// The Collections tile (GLOSSARY: Collection), at each size, and the list it opens.
    @Test func homeCollections() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        for size in TileSize.allCases {
            let order: [HomeTile] = [.collections, .storage]
            preferences.homeTiles = HomeLayout(
                order: order, hidden: Set(HomeTile.kinds).subtracting(order), small: size == .small ? Set(order) : [],
                extraLarge: size == .extraLarge ? [.collections] : []
            ).preferences
            try await connection.save(preferences)
            let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
            try await Self.until("the collections") { connection.collections?.items.isEmpty == false }
            try await Self.settle()
            Self.screenshot(window, "01-home-collections-\(size.rawValue)")
        }
        let list = try Self.show(NavigationStack { CollectionsView() }.tint(.quaiAccent), connection)
        try await Self.settle()
        Self.screenshot(list, "01-home-collections-list")
    }

    /// The Home the App Store shows (apps/ios/AppStore): the Machine small, the Transfers, the last downloads' posters.
    @Test func homeForTheStore() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout(
            order: [.machine, .services, .transfers, .downloaded, .upcoming], hidden: [], small: [.machine, .services]
        ).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("the machine, the transfers and the titles", timeout: .seconds(60)) {
            connection.machine?.now != nil && connection.transfers != nil && connection.services != nil
                && connection.downloaded != nil && connection.upcoming != nil && connection.fixes != nil
                && connection.requests != nil && connection.alerts != nil
        }
        // The posters load after what names them.
        try await Self.settle(4)
        Self.screenshot(window, "01-home-store")
    }

    /// The tile gallery over the Home: every tile with each of its views, as the Home draws it, Upcoming's
    /// calendar already on the Home.
    @Test func tileGallery() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout.standard.adding(.upcomingCalendar, toBoard: 0).preferences
        try await connection.save(preferences)
        // The Home alone reads nothing by itself: the tabs do, when one opens.
        await connection.reload(.home)
        let window = try Self.show(HomeView(tab: .constant(.home), gallery: true).tint(.quaiAccent).preferredColorScheme(.dark), connection)
        try await Self.until("the Home's tiles, the library and the trackers", timeout: .seconds(60)) {
            connection.upcoming != nil && connection.library != nil && connection.trackersTile != nil && connection.services != nil
                && connection.spotted != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-tile-gallery")
        // Closed before the next screen: a sheet left open keeps the scene's drags to itself.
        window.rootViewController?.dismiss(animated: false)
        try await Self.settle()
    }

    /// A tile of the Home being arranged is picked up from its middle, not only from its corner
    /// buttons: UIKit is asked what a finger held there would lift, down the middle of the screen.
    /// A corner button is 44 pt high: 100 pt in a row that lift are a tile.
    @Test func homeEditingLiftsATileFromItsMiddle() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home, editsHome: true), connection)
        try await Self.until("the Home's tiles and the library") {
            connection.upcoming != nil && connection.library != nil && connection.services != nil
        }
        try await Self.settle()
        // On a slow simulator the tiles are drawn before they take a drag, and take one before they
        // give what it lifts: what is waited for is a tile lifted from its middle.
        var tallest = 0
        try await Self.until("a tile lifted by a finger held on its middle") {
            tallest = Self.tallestLift(in: window)
            return tallest > 5
        }
        #expect(tallest > 5, "a finger held on the middle of a tile lifts nothing")
    }

    @Test func upcoming() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            NavigationStack { UpcomingView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("what's coming and going") { connection.upcoming != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-upcoming")
    }

    /// Upcoming as a calendar: this week, its strip and its days.
    @Test(.enabled(if: everyScreen, "not a main screen")) func upcomingCalendar() async throws {
        // The iPhone's choice, put back as it was: the other screens show the list.
        UserDefaults.standard.set(UpcomingShownAs.calendar.rawValue, forKey: UpcomingShownAs.storageKey)
        defer { UserDefaults.standard.removeObject(forKey: UpcomingShownAs.storageKey) }
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            NavigationStack { UpcomingView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("what's coming and going") { connection.upcoming != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-upcoming-calendar")
    }

    /// The Home with its Upcoming tile as a calendar: this week's strip over the soonest rows.
    @Test(.enabled(if: everyScreen, "not a main screen")) func homeUpcomingTileAsACalendar() async throws {
        let connection = try await Self.pairedConnection()
        var preferences = try await connection.preferences()
        preferences.homeTiles = HomeLayout.standard.replacing(.upcoming, with: .upcomingCalendar).preferences
        try await connection.save(preferences)
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
        try await Self.until("the Home's tiles and counts", timeout: .seconds(60)) {
            connection.fixes != nil && connection.requests != nil && connection.upcoming != nil && connection.alerts != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-upcoming-calendar-tile")
    }

    /// Storage from the Home's disk tile: the preview's month of readings and its marks.
    @Test func storage() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            NavigationStack { StorageView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        // The Free up space row too, and Free up space's mark on the chart.
        try await Self.until("the disks over 30 days, and what only seeds") {
            connection.storage != nil && connection.seedingOnly != nil
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-storage")
        guard everyScreen else { return }

        // A mark picked, in light: its row filled edge to edge, within the card's corners.
        // The first row takes the card's top corners; the second has none, square on every side.
        let marks = connection.storage?.disks.first?.marks ?? []
        try #require(marks.count > 2, "Fewer than three marks in the preview's Storage")
        for (mark, name) in [(marks[0], "01-home-storage-mark"), (marks[1], "01-home-storage-mark-second")] {
            let picked = try Self.show(
                NavigationStack { StorageView(mark: mark.id) }.tint(.quaiAccent).preferredColorScheme(.light),
                connection
            )
            try await Self.settle()
            Self.screenshot(picked, name)
        }

        // Its sheet: a movie with a cross-seed under another name, folded, and one alone.
        let sheet = try Self.show(
            FreeUpSpaceSheet().tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(sheet, "01-home-storage-free-up-space")

        // Every title ticked: Deselect all, and what Remove takes.
        let all = try #require(connection.seedingOnly).items.allPickedOrNone(after: [])
        let ticked = try Self.show(
            FreeUpSpaceSheet(picked: all).tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(ticked, "01-home-storage-free-up-space-all")

        // One ticked, in light.
        let one = try Self.show(
            FreeUpSpaceSheet(picked: Set(all.prefix(1))).tint(.quaiAccent),
            connection, style: .light
        )
        try await Self.settle()
        Self.screenshot(one, "01-home-storage-free-up-space-light")

        // The cross-seed's title ticked and unfolded: each torrent, where it seeds.
        let crossSeeded = try #require(
            connection.seedingOnly?.items.first { $0.torrents.count > 1 },
            "No title with a cross-seed in the preview's Free up space"
        )
        let unfolded = try Self.show(
            ScrollView {
                SeedingOnlyRow(item: crossSeeded, picked: true, unfolded: true) {} unfold: {}
                    .padding()
            }
            .background(Palette.background)
            .tint(.quaiAccent)
            .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(unfolded, "01-home-storage-free-up-space-unfolded")
    }

    /// Trackers from the Home's trackers tile: the preview's month of ratios, one tracker not read.
    @Test func trackers() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            NavigationStack { TrackersView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("the ratios over 30 days") { connection.trackers != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-trackers")
        guard everyScreen else { return }
        // Under the ratios, Prowlarr's other indexers.
        if let scroll = Self.scrollView(in: window) {
            let bottom = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
            scroll.setContentOffset(CGPoint(x: 0, y: max(0, bottom)), animated: false)
        }
        try await Self.settle()
        Self.screenshot(window, "01-home-trackers-bottom")
    }

    /// A tracker's page: its downloads under the ratio's curve, then in one list, the costliest first.
    @Test(.enabled(if: everyScreen, "not a main screen")) func trackerPage() async throws {
        let connection = try await Self.pairedConnection()
        await connection.loadTrackers(.month)
        try await Self.until("the trackers' downloads") { connection.trackers?.countsDownloads == true }
        for (id, name) in [("tracker-demo-lantern", "01-home-tracker-page"), ("tracker-demo-aurora", "01-home-tracker-page-aurora")] {
            let window = try Self.show(
                NavigationStack { TrackerPage(id: id, period: .constant(.month)) }.tint(.quaiAccent).preferredColorScheme(.dark),
                connection
            )
            try await Self.settle()
            Self.screenshot(window, name)
            if let scroll = Self.scrollView(in: window) {
                let bottom = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
                scroll.setContentOffset(CGPoint(x: 0, y: max(0, bottom)), animated: false)
            }
            try await Self.settle()
            Self.screenshot(window, "\(name)-bottom")
        }

        // A download picked, in light: its mark joined to the curve, its row filled edge to edge and
        // square (the second of its list), its caption on one line.
        let downloads = connection.trackers?.entry("tracker-demo-lantern")?.downloads ?? []
        let owing = downloads.of(.owing)
        try #require(owing.count > 1, "Fewer than two owing downloads on the preview's Lantern")
        let picked = try Self.show(
            NavigationStack { TrackerPage(id: "tracker-demo-lantern", period: .constant(.month), picked: owing[1].hash) }
                .tint(.quaiAccent).preferredColorScheme(.light),
            connection
        )
        try await Self.settle()
        Self.screenshot(picked, "01-home-tracker-page-picked")
    }

    /// The Services screen behind the tile: what answers and the VPN, then every service by what it does; and with one down, its
    /// row's Restart.
    @Test func services() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            NavigationStack { ServicesView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("the services") { connection.services != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-services")
        // Shown as if Radarr had stopped answering: the preview's all answer.
        var services = try #require(connection.services)
        let radarr = try #require(services.items.firstIndex { $0.service == .radarr })
        services.items[radarr].answers = false
        services.items[radarr].notAnsweringSince = 1_797_000_000_000
        connection.services = services
        try await Self.settle()
        Self.screenshot(window, "01-home-services-down")
    }

    /// The Alerts screen behind the Home's alerts count: each alert going on, Test again where it applies.
    @Test func alerts() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            NavigationStack { AlertsView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("the alerts") { connection.alerts != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-alerts")
    }

    /// The To fix screen behind the Home's count: each problem's card, V3X's Low ratio and C411's Ratio back among them.
    @Test func fixes() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            NavigationStack { FixesView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("the problems to fix") { connection.fixes != nil }
        try await Self.settle()
        Self.screenshot(window, "01-home-to-fix")
    }

    @Test func library() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .library), connection)
        try await Self.until("the library") { connection.library != nil }
        try await Self.settle()
        Self.screenshot(window, "02-library")

        if everyScreen {
            // Every poster fact chosen.
            UserDefaults.standard.set(PosterFacts(Set(PosterFact.allCases)).rawValue, forKey: PosterFacts.storageKey)
            defer { UserDefaults.standard.removeObject(forKey: PosterFacts.storageKey) }
            try await Self.settle()
            Self.screenshot(window, "02-library-poster-facts")

            // The other layouts; the small posters with their facts, then without.
            defer { UserDefaults.standard.removeObject(forKey: LibraryLayout.storageKey) }
            UserDefaults.standard.set(LibraryLayout.smallPosters.rawValue, forKey: LibraryLayout.storageKey)
            try await Self.settle()
            Self.screenshot(window, "02-library-small-posters-facts")
            UserDefaults.standard.removeObject(forKey: PosterFacts.storageKey)
            try await Self.settle()
            Self.screenshot(window, "02-library-small-posters")
            UserDefaults.standard.set(LibraryLayout.list.rawValue, forKey: LibraryLayout.storageKey)
            try await Self.settle()
            Self.screenshot(window, "02-library-list")
            UserDefaults.standard.removeObject(forKey: LibraryLayout.storageKey)
        }

        let item = try #require(connection.library?.items.first { $0.id == "movie:57" }, "Sintel isn't in the preview's library")
        let detail = try Self.show(
            LibraryView().sheet(isPresented: .constant(true)) {
                TitleSheet { TitleDetailView(item: item) }
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .tint(.quaiAccent)
            .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(detail, "02-library-title")

        // Its file, further down its page: the subtitles beside it, those for the hearing impaired said so.
        let file = try #require(try await connection.titleDetail(item).file, "Sintel has no file in the preview")
        let subtitles = try await connection.titleSubtitles(item)
        let fileSection = try Self.show(
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    MediaFileSection(file: file, subtitles: subtitles?.of(item.id), subtitlesSearch: SubtitlesSearch(), searchSubtitles: { _ in })
                }
                .padding()
            }
            .tint(.quaiAccent)
            .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(fileSection, "02-library-title-file")
        guard everyScreen else { return }

        // Its collection, the missing movies ticked, with an add's settings under them.
        let collection = try #require(try await connection.titleDetail(item).collection, "Sintel is in no collection in the preview")
        let collected = try Self.show(
            NavigationStack { CollectionView(collection: collection) {} }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(collected, "02-library-collection")

        // A series of the library: its Add more seasons button, for the seasons not in Sonarr yet.
        let series = try #require(connection.library?.items.first { $0.moreSeasons != nil }, "No series with an id in the preview's library")
        let seriesDetail = try Self.show(
            LibraryView().sheet(isPresented: .constant(true)) {
                TitleSheet { TitleDetailView(item: series) }
                    .presentationDetents([.large])
            }
            .tint(.quaiAccent)
            .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(seriesDetail, "02-library-series")

        // A face on a title's page: the person's page and filmography (the demo's made-up creator).
        let person = try Self.show(
            LibraryView().sheet(isPresented: .constant(true)) {
                NavigationStack { PersonView(id: 7001, name: "Maren Holt") {} }
                    .presentationDetents([.large])
            }
            .tint(.quaiAccent)
            .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle(5)
        Self.screenshot(person, "02-library-person")

        // Where the Home's Wanted tile leads.
        let wanted = try Self.show(
            NavigationStack { TileTitlesView(shows: .wanted) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(wanted, "02-library-wanted")

        // Where the large tile's line leads.
        let notOutYet = try Self.show(
            NavigationStack { TileTitlesView(shows: .notOutYet) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(notOutYet, "02-library-not-out-yet")
    }

    /// Where the Downloaded tile leads: what came and when, under each title.
    /// An interactive search's releases, one of them opened, and the page once every release is rejected and hidden.
    @Test func releases() async throws {
        let connection = try await Self.pairedConnection()
        await connection.loadLibrary()
        let item = try #require(connection.library?.items.first { $0.title == "Tears of Steel" }, "Tears of Steel isn't in the preview's library")
        let search = connection.interactiveSearch(item.id, title: item.title, in: item)
        let list = try Self.show(ReleasesPage(interactive: search) {}.tint(.quaiAccent).preferredColorScheme(.dark), connection)
        try await Self.until("the releases") { search.releases != nil }
        try await Self.settle()
        Self.screenshot(list, "02-library-releases")

        let found = try #require(search.releases)
        let linked = try #require(found.items.first { $0.page != nil && $0.freeleechLabel != nil }, "No release with a page in the preview")
        let page = try Self.show(
            NavigationStack { ReleasePage(release: linked, interactive: search) {} }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(page, "02-library-release")

        let rejected = Releases(items: found.items.map { release in
            var refused = release
            refused.rejected = true
            refused.rejections = ["Existing file and the Quality profile does not allow upgrades"]
            return refused
        })
        let refused = InteractiveSearch(id: item.id, title: item.title, serviceName: "Radarr", search: { rejected }, grab: { _ in })
        let hidden = try Self.show(ReleasesPage(interactive: refused) {}.tint(.quaiAccent).preferredColorScheme(.dark), connection)
        try await Self.until("the rejected releases") { refused.releases != nil }
        try await Self.settle()
        Self.screenshot(hidden, "02-library-releases-rejected")
        refused.hidesRejected = true
        try await Self.settle()
        Self.screenshot(hidden, "02-library-releases-hidden")
    }

    @Test(.enabled(if: everyScreen, "not a main screen")) func downloaded() async throws {
        let connection = try await Self.pairedConnection()
        await connection.loadLibrary()
        await connection.loadDownloaded()
        #expect(connection.downloaded?.items.isEmpty == false)
        let window = try Self.show(
            NavigationStack { TileTitlesView(shows: .downloaded) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(window, "02-library-downloaded")
    }

    /// Added to library and Downloaded side by side, then large.
    @Test func homeDownloaded() async throws {
        let connection = try await Self.pairedConnection()
        for (name, small) in [("small", [HomeTile.addedToLibrary, .downloaded]), ("large", [])] {
            var preferences = try await connection.preferences()
            preferences.homeTiles = HomeLayout(order: [.addedToLibrary, .downloaded], hidden: [], small: Set(small)).preferences
            try await connection.save(preferences)
            let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
            try await Self.until("the library and what was downloaded", timeout: .seconds(60)) {
                connection.library != nil && connection.downloaded?.items.isEmpty == false && connection.upcoming != nil
                    && connection.fixes != nil && connection.requests != nil
            }
            try await Self.settle()
            Self.screenshot(window, "01-home-downloaded-\(name)")
        }
    }

    /// One home with both kinds of client. Keep its list still while each tile's destination is shown.
    @Test(.enabled(if: everyScreen, "not a main screen")) func usenetTransfers() async throws {
        let connection = Connection()
        let sab = ServiceState(service: .sabnzbd, answers: true, version: "5.2.1", figures: [
            .init(what: "torrents", count: 2), .init(what: "size", bytes: 6_000_000_000),
        ])
        let seed = ServiceState(service: .qbittorrent, answers: true, figures: [
            .init(what: "torrents", count: 1), .init(what: "seeding", count: 1), .init(what: "size", bytes: 800_000_000),
        ])
        let services = Components.Schemas.ServicesOverview(items: [sab, seed])
        connection.services = services
        connection.torrents = Torrents(torrents: [
            .init(hash: "one", name: "Northern Lights", client: .sabnzbd, state: .downloading, progress: 0.62, sizeBytes: 4_000_000_000, down: 12_000_000, up: 0, remainingSeconds: 127, ratio: 0, removable: true),
            .init(hash: "two", name: "The Glass Coast", client: .sabnzbd, state: .paused, progress: 0.15, sizeBytes: 2_000_000_000, down: 0, up: 0, ratio: 0, removable: true),
            .init(hash: "three", name: "Open Skies", client: .qbittorrent, state: .seeding, progress: 1, sizeBytes: 800_000_000, down: 0, up: 300_000, ratio: 1.25, tracker: "tracker.example", removable: true),
        ], unavailable: [])
        let tiles = TileRow {
            ServiceTile(item: sab, vpn: nil)
            ServiceTile(item: seed, vpn: nil)
        }
        .padding(Metrics.gutter)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.background.ignoresSafeArea())
        let home = try Self.show(tiles, connection)
        try await Self.settle()
        Self.screenshot(home, "transfers-tiles")
        for (name, client) in [("usenet", services.focusedClient(sab)), ("torrent", services.focusedClient(seed)), ("mixed", nil), ("silent", services.focusedClient(seed)), ("empty", nil)] {
            if name == "silent" {
                connection.torrents = .init(torrents: connection.torrents?.torrents.of(sab) ?? [], unavailable: [.qbittorrent])
            }
            if name == "empty" {
                connection.services = .init(items: [sab])
                connection.torrents = .init(torrents: [], unavailable: [])
            }
            let screen = NavigationStack { TransfersView(client: client) }.tint(.quaiAccent).environment(\.scenePhase, .inactive)
            let window = try Self.show(screen, connection)
            try await Self.settle()
            Self.screenshot(window, "transfers-\(name)")
        }
    }

    /// The Transfers tile (GLOSSARY), naming the home's download client: small beside its speeds, then large.
    @Test func homeTransfers() async throws {
        let connection = try await Self.pairedConnection()
        for (name, small) in [("small", [HomeTile.transfers, .transfersSpeeds]), ("large", [])] {
            let order: [HomeTile] = [.transfers, .transfersSpeeds]
            var preferences = try await connection.preferences()
            preferences.homeTiles = HomeLayout(order: order, hidden: Set(HomeTile.kinds).subtracting(order), small: Set(small)).preferences
            try await connection.save(preferences)
            let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home), connection)
            try await Self.until("the transfers and the services") { connection.transfers != nil && connection.services != nil }
            try await Self.settle()
            Self.screenshot(window, "01-home-transfers-\(name)")
        }
    }

    /// Delete's confirmation over the Library, for the first title whose torrents are the person's to keep seeding or not.
    @Test(.enabled(if: everyScreen, "not a main screen")) func libraryDelete() async throws {
        let connection = try await Self.pairedConnection()
        await connection.loadLibrary()
        var asked: TitleToDelete?
        for item in connection.library?.items ?? [] where item.canBeDeleted {
            let deletion = try await connection.titleDeletion(item.id)
            guard deletion.asksAboutTorrents, deletion.spaceBack != nil else { continue }
            asked = TitleToDelete(id: item.id, title: item.title)
            break
        }
        let target = try #require(asked, "No title of the preview's library seeds")
        let window = try Self.show(
            LibraryView().deleteTitleSheet(.constant(target))
                .tint(.quaiAccent)
                .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle(4)
        Self.screenshot(window, "02-library-delete")
    }

    /// Delete season's confirmation, for the first season of the preview's library that can go alone.
    @Test(.enabled(if: everyScreen, "not a main screen")) func seasonDelete() async throws {
        let connection = try await Self.pairedConnection()
        await connection.loadLibrary()
        var asked: TitleToDelete?
        for item in connection.library?.items ?? [] where item.kind == .series {
            guard let season = try? await connection.titleDetail(item).seasons?.first(where: { $0.deletable == true }) else { continue }
            asked = TitleToDelete(id: season.id, title: item.title, seasonName: season.name, titleId: item.id)
            break
        }
        let target = try #require(asked, "No season of the preview's library can be deleted")
        let window = try Self.show(
            LibraryView().deleteTitleSheet(.constant(target))
                .tint(.quaiAccent)
                .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle(4)
        Self.screenshot(window, "02-library-delete-season")
    }

    @Test func activity() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .activity), connection)
        try await Self.until("the journal") { !connection.journal.isEmpty || connection.failure(of: \.journal) != nil }
        try await Self.settle()
        Self.screenshot(window, "03-activity")
        guard everyScreen else { return }

        // A grab unfolded: its metadata, label and value; then entries longer than their lines, folded and unfolded.
        let grab = try #require(connection.journal.first { $0.metadata?.isEmpty == false })
        let unfolded = try Self.show(
            ScrollView {
                Card(spacing: 16) {
                    JournalRow(entry: grab, unfolded: true)
                    ForEach(Self.longEntries, id: \.id) { JournalRow(entry: $0) }
                    ForEach(Self.longEntries, id: \.id) { JournalRow(entry: $0, unfolded: true) }
                }
                .padding()
            }
            .background(Palette.background)
            .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(unfolded, "03-activity-unfolded")
    }

    /// What the preview's journal doesn't have: an episode, a headline longer than its line, an alert's long
    /// reason, a release's name, and an entry of a Quai Home that writes no lines yet.
    private static let longEntries: [JournalEntry] = [
        JournalEntry(id: "1", at: Date.now.timeIntervalSince1970 * 1000, level: .info, source: .sonarr, kind: "media.imported", text: "", headline: "Harbor Lights · S02E09", subline: "Imported"),
        JournalEntry(id: "2", at: Date.now.timeIntervalSince1970 * 1000, level: .warn, source: .sonarr, kind: "alert.raised", text: "", headline: "Reports a problem", subline: "Unable to communicate with qBittorrent. Failed to connect to qBittorrent, please check your settings."),
        JournalEntry(id: "0", at: Date.now.timeIntervalSince1970 * 1000, level: .info, source: .jellyfin, kind: "playback.stopped", text: "", headline: "Harbor Lights and the Lantern Keepers · S03E06", subline: "Stopped", metadata: [.init(label: "Player", value: "Chrome")]),
        JournalEntry(id: "3", at: Date.now.timeIntervalSince1970 * 1000, level: .info, source: .cleanuparr, kind: "cleanuparr.cleaned", text: "", headline: "Harbor Lights · Season 2", subline: "Seed cleanup", metadata: [.init(label: "Ratio", value: "2.1"), .init(label: "Seeded", value: "14 days"), .init(label: "Space", value: "6 GB back"), .init(label: "Release", value: "Harbor.Lights.S02.2160p.WEB.DV.HDR10.DDP5.1.HEVC-QUAI")]),
        JournalEntry(id: "4", at: Date.now.timeIntervalSince1970 * 1000, level: .info, source: .sonarr, kind: "media.grabbed", text: "Sonarr grabbed a release of Harbor Lights · S02E09"),
    ]
    /// What's new over the Home after an update: in a home that has everything it tells.
    @Test(arguments: everyScreen ? [UIUserInterfaceStyle.dark, .light] : [.dark])
    func whatsNew(style: UIUserInterfaceStyle) async throws {
        let connection = try await Self.pairedConnection()
        let suite = "AppScreenshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let opening = WhatsNewOpening(seen: SeenNovelties(defaults: defaults))
        let window = try Self.show(RootView(pendingLink: .constant(nil), whatsNew: opening), connection, style: style)
        try await Self.until("the Home's tiles") { connection.upcoming != nil && connection.library != nil }
        await opening.launched(isPaired: true) { "preview" }
        #expect(opening.isShown)
        try await Self.settle()
        Self.screenshot(window, style == .dark ? "01-home-whats-new" : "01-home-whats-new-light")
    }

    @Test func settings() async throws {
        let connection = try await Self.pairedConnection()
        // The Home reads the flows and the preferences: Settings then lists its Flows as it opens,
        // never an empty section that fills a moment later.
        await connection.loadPreferences()
        #expect(connection.flows?.isEmpty == false)
        // The home's alert settings too: Alerts opens on This home, then This iPhone, at once.
        try await connection.loadAlertSettings()
        // And the kinds the home watches, No source off: To fix opens on This home, that one greyed for this iPhone.
        try await connection.saveFixSettings(Components.Schemas.FixSettings.standard.watching(.noSource, false))
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .settings), connection)
        try await Self.settle(5)
        Self.screenshot(window, "04-settings")
        guard everyScreen else {
            // The preview's home is one for the whole run: the screens after this one read its fixes.
            try await connection.saveFixSettings(.standard)
            return
        }
        // Its end: Help, then About with the versions Quai Home said.
        try await Self.until("Quai Home's health") { connection.health != nil }
        if let scroll = Self.scrollView(in: window) {
            let bottom = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
            scroll.setContentOffset(CGPoint(x: 0, y: max(0, bottom)), animated: false)
        }
        try await Self.settle()
        Self.screenshot(window, "04-settings-about")

        let notifications = try Self.show(
            NavigationStack { NotificationSettingsView(page: .alerts) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        // Its toggles show once the iPhone's notification settings and the preferences are read:
        // a fixed wait took the picture before, while the other screens' tests loaded alongside.
        try await Self.until("the notification toggles") { Self.hasSwitch(in: notifications) }
        try await Self.settle()
        Self.screenshot(notifications, "05-settings-notifications")

        // Today's releases on, with its time.
        var preferences = try #require(connection.devicePreferences)
        preferences.todaysReleasesAt = "09:00"
        try await connection.save(preferences)
        let upcoming = try Self.show(
            NavigationStack { NotificationSettingsView(page: .upcoming) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("Upcoming's toggles") { Self.hasSwitch(in: upcoming) }
        try await Self.settle()
        Self.screenshot(upcoming, "05-settings-upcoming")

        let toFix = try Self.show(
            NavigationStack { NotificationSettingsView(page: .toFix) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("To fix's toggles") { Self.hasSwitch(in: toFix) }
        try await Self.settle()
        Self.screenshot(toFix, "05-settings-to-fix")
        // Back to every kind: the other screens show the whole To fix list.
        try await connection.saveFixSettings(.standard)

        let flows = try Self.show(
            NavigationStack { FlowsView() }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle()
        Self.screenshot(flows, "05-settings-flows")

        // The Playback flow in the editor: the viewers and the players it follows, among those the
        // media server names, everyone and every player on.
        let playback = try Self.show(
            NavigationStack { FlowEditorView(start: .existing("playback")) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("the playback editor's switches") { Self.hasSwitch(in: playback) }
        try await Self.settle()
        Self.screenshot(playback, "05-settings-flow-playback")

        // The Download flow in the editor: its name, the preview of its Live Activity, its
        // colour and symbol, what it follows, then its steps.
        #expect(try await connection.listFlows().contains { $0.id == "download" })
        let editor = try Self.show(
            NavigationStack { FlowEditorView(start: .existing("download")) }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.until("the editor's switch") { Self.hasSwitch(in: editor) }
        try await Self.settle()
        Self.screenshot(editor, "05-settings-flow-editor")
    }

    /// The Search tab before a search: Seerr's genres and lists, which the tabs read when it opens. Then one of them opened, the best rated first, with a filter on.
    @Test func seerrLists() async throws {
        let connection = try await Self.pairedConnection()
        let search = try Self.show(RootView(pendingLink: .constant(nil), tab: .search), connection)
        try await Self.until("the lists") { connection.seerrLists != nil && connection.seerrGenresShown != nil }
        try await Self.settle()
        Self.screenshot(search, "07-search-lists")

        var query = SeerrListQuery()
        query.asked = .init(order: .rating, rating: .seven)
        let list = SeerrListView(id: "popularMovies", name: "Popular movies", query: query)
        let opened = try Self.show(NavigationStack { list }.tint(.quaiAccent).preferredColorScheme(.dark), connection)
        try await Self.settle()
        Self.screenshot(opened, "07-search-list")
    }

    /// The search with "sintel" typed: Seerr's results, each with where it stands.
    @Test func search() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(
            SearchView(link: .constant(nil), query: "sintel").tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        // The search waits for a pause in the typing, then asks Radarr and Sonarr (the first call
        // also finds the server's address), then the posters load.
        try await Self.settle(10)
        Self.screenshot(window, "07-search")
        guard everyScreen else { return }

        // A series' Add: its seasons in Sonarr, the first one checked, and the profile and folder of
        // the series last added; or its next seasons, or later.
        let station = SearchResult(
            kind: .series,
            tmdbId: 90_228,
            tvdbId: 422_712,
            title: "The Quiet Station",
            year: 2024,
            posterUrl: nil,
            overview: nil,
            state: .requestable,
            runtimeMinutes: 48,
            genres: ["Drama", "Mystery"],
            network: "Harbor TV"
        )
        for (requests, name) in [(false, "07-search-add"), (true, "07-search-request")] {
            let sheet = try Self.show(
                SearchView(link: .constant(nil), query: "sintel").sheet(isPresented: .constant(true)) {
                    AddSheet(result: station, requests: requests) { _ in }
                        .presentationDetents([.large])
                        .presentationDragIndicator(.visible)
                }
                .tint(.quaiAccent)
                .preferredColorScheme(.dark),
                connection
            )
            try await Self.settle(5)
            Self.screenshot(sheet, name)
        }

        // A result tapped that isn't in the library yet: what Sonarr says of it, Seerr's title
        // info, and the Add button.
        let preview = try Self.show(
            TitleSheet { SearchResultDetail(result: station, state: .requestable) {} }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle(5)
        Self.screenshot(preview, "07-search-preview")

        // A series asked for in Seerr: approved in Requests, so no button.
        let asked = try Self.show(
            TitleSheet { SearchResultDetail(result: station, state: .requested) {} }.tint(.quaiAccent).preferredColorScheme(.dark),
            connection
        )
        try await Self.settle(5)
        Self.screenshot(asked, "07-search-preview-requested")
    }

    /// The Search tab before a search: the Seerr lists (GLOSSARY) as rows of posters.
    @Test func searchSeerrLists() async throws {
        let connection = try await Self.pairedConnection()
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .search), connection)
        try await Self.until("the Seerr lists") { connection.seerrLists?.items.isEmpty == false }
        // Their posters load after them.
        try await Self.settle(5)
        Self.screenshot(window, "07-search-lists")
    }

    @Test func liveSheet() async throws {
        let connection = try await Self.pairedConnection()
        // The preview's download becomes an activity a few seconds after the start.
        for _ in 0..<30 where connection.activities.isEmpty {
            try await Task.sleep(for: .seconds(1))
            await connection.refresh()
        }
        #expect(!connection.activities.isEmpty, "No live bar: the preview's download didn't reach the app")
        let window = try Self.show(RootView(pendingLink: .constant(nil), tab: .home, showsLive: true), connection)
        try await Self.settle()
        Self.screenshot(window, "06-live-sheet")
        guard everyScreen else { return }

        // A playback as Live now shows it (nothing plays in the preview): a movie of the library by its
        // poster, how far in it is of how long, its player and its viewer, its streams; then paused, one the library hasn't.
        await connection.loadLibrary()
        let movie = try #require(connection.library?.items.first { $0.kind == .movie && $0.posterUrl != nil && $0.tmdbId != nil }, "No movie with a poster in the preview")
        func playing(_ title: String, tmdbId: Int, paused: Bool, more: String) throws -> RunningPlayback {
            let at = paused ? #""positionSeconds":2541"# : #""startsAt":\#(Date.now.timeIntervalSince1970 - 2541)"#
            return try .test(
                title, key: "playback:\(tmdbId)", paused: paused,
                playback: #"{"player":"Living Room","viewer":"Guest","runtimeSeconds":7938,\#(at),"title":{"kind":"movie","tmdbId":\#(tmdbId)}}"#,
                more: more
            )
        }
        let direct = #"""
        "app":"Apple TV","video":{"file":"4K · HEVC · Dolby Vision","method":"directPlay"},\#
        "audio":{"file":"E-AC-3 5.1","method":"directPlay"},"actions":["playback.playPause","playback.stop"]
        """#
        // Transcoded, on a player that can't be controlled.
        let transcoded = #"""
        "app":"Plex Web","video":{"file":"4K · HEVC · Dolby Vision","sent":"720p · H.264","method":"transcode"},\#
        "audio":{"file":"TrueHD 7.1","sent":"AAC 2.0","method":"transcode"},"actions":[]
        """#
        let cards = try Self.show(
            ScrollView {
                VStack(spacing: Metrics.tileSpacing) {
                    try? PlayingCard(playback: playing(movie.title, tmdbId: movie.tmdbId ?? 0, paused: false, more: direct))
                    try? PlayingCard(playback: playing("A title the library hasn't", tmdbId: -1, paused: true, more: transcoded))
                }
                .padding(Metrics.gutter)
            }
            .background(Palette.background)
            .preferredColorScheme(.dark),
            connection
        )
        try await Self.settle(5)
        Self.screenshot(cards, "06-live-playing")
    }

    // MARK: Helpers

    /// The windows shown so far: kept until the end of the run, so a screen's tasks don't stop under it.
    private static var windows: [UIWindow] = []

    /// A new connection paired with a fresh code from the preview server's console route, as the console's QR code.
    private static func pairedConnection() async throws -> Connection {
        let base = try #require(previewURL)
        var request = URLRequest(url: base.appending(path: "console-api/pairing-codes"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["serverUrls": [base.absoluteString]])
        let (data, response) = try await URLSession.shared.data(for: request)
        #expect((response as? HTTPURLResponse)?.statusCode == 200, "The preview server at \(base) gave no pairing code")
        let body = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let link = try #require((body["link"] as? String).flatMap(URL.init(string:)).flatMap(PairingLink.init))
        let connection = Connection()
        connection.disconnect()
        try await connection.pair(link, name: "Screenshots")
        return connection
    }

    /// How many times this iPhone asked each route of the preview server: `["GET /api/library": 1]`.
    private static func requests(of connection: Connection) async throws -> [String: Int] {
        let base = try #require(previewURL)
        let token = try #require(connection.reportSecrets.first)
        var request = URLRequest(url: base.appending(path: "preview/requests"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, _) = try await URLSession.shared.data(for: request)
        return try JSONDecoder().decode([String: Int].self, from: data)
    }

    /// The view full screen, in a window of its own above the test host's.
    private static func show(
        _ view: some View,
        _ connection: Connection,
        style: UIUserInterfaceStyle = .dark
    ) throws -> UIWindow {
        for window in windows { window.isHidden = true }
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = style
        // The screens as the app shows them in front: a window of the test host isn't active of
        // itself, and a tab reads only once the app is (`TabOpening`). `Launching` sets its own.
        window.rootViewController = UIHostingController(rootView: view.environment(connection).environment(\.scenePhase, .active))
        window.makeKeyAndVisible()
        windows.append(window)
        return window
    }

    /// Whether a toggle (a UISwitch under SwiftUI's) shows anywhere in the view.
    private static func hasSwitch(in view: UIView) -> Bool {
        view is UISwitch || view.subviews.contains { hasSwitch(in: $0) }
    }

    /// How many points in a row, 20 apart down the middle of the window, a finger held there lifts something from.
    private static func tallestLift(in window: UIWindow) -> Int {
        let drags = dragInteractions(in: window)
        let lifts = stride(from: 200.0, to: window.bounds.height - 120, by: 20).map { height in
            let finger = HeldFinger(at: CGPoint(x: window.bounds.midX, y: height), in: window)
            return drags.contains { $0.delegate?.dragInteraction($0, itemsForBeginning: finger).isEmpty == false }
        }
        return lifts.split(separator: false).map(\.count).max() ?? 0
    }

    /// Every drag interaction in the view, depth first.
    private static func dragInteractions(in view: UIView) -> [UIDragInteraction] {
        view.interactions.compactMap { $0 as? UIDragInteraction } + view.subviews.flatMap { dragInteractions(in: $0) }
    }

    /// The first scroll view that scrolls vertically, depth first: a screen's content.
    private static func scrollView(in view: UIView) -> UIScrollView? {
        if let scroll = view as? UIScrollView, scroll.contentSize.height > scroll.bounds.height { return scroll }
        for child in view.subviews {
            if let found = scrollView(in: child) { return found }
        }
        return nil
    }

    private static func until(
        _ what: String,
        // CI's simulator is at times ten times slower than the run before; a wait that is met ends at once.
        timeout: Duration = .seconds(60),
        _ condition: () -> Bool
    ) async throws {
        let deadline = ContinuousClock.now + timeout
        while !condition() {
            guard ContinuousClock.now < deadline else {
                Issue.record("Waited \(timeout) for \(what)")
                return
            }
            try await Task.sleep(for: .milliseconds(100))
        }
    }

    /// Lets images and animations finish before a screenshot: until the screen in front has drawn the
    /// same for half a second, two seconds at most (what every screen waited before, most of the
    /// suite's time). With `seconds`, that long whatever shows: a wait for more than the drawing.
    private static func settle(_ seconds: Double? = nil) async throws {
        guard seconds == nil, let window = windows.last else {
            return try await Task.sleep(for: .seconds(seconds ?? 2))
        }
        let deadline = ContinuousClock.now + .seconds(2)
        var drawn = pixels(of: window)
        var still = ContinuousClock.now
        while ContinuousClock.now < deadline, ContinuousClock.now - still < .milliseconds(500) {
            try await Task.sleep(for: .milliseconds(100))
            let now = pixels(of: window)
            // A frame that couldn't be read is not a still one: the whole wait, as before.
            if now == nil || now != drawn {
                drawn = now
                still = ContinuousClock.now
            }
        }
    }

    /// What the window draws now, at one pixel a point: enough to tell two frames apart.
    private static func pixels(of window: UIWindow) -> Data? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        return image.cgImage?.dataProvider?.data as Data?
    }

    private static func screenshot(_ window: UIWindow, _ name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        guard let directory = ProcessInfo.processInfo.environment["QUAI_SCREENSHOTS_DIR"] else { return }
        let folder = URL(fileURLWithPath: directory)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        // The CI's second run, in French: its pictures beside the English ones, "fr-01-home".
        let language = Bundle.main.preferredLocalizations.first ?? "en"
        let file = language == "en" ? name : "\(language)-\(name)"
        try? image.pngData()?.write(to: folder.appending(path: "\(file).png"))
    }
}

/// The app's scene as iOS opens it: inactive, then active once the test says so.
@MainActor
@Observable
private final class LaunchPhase {
    var phase = ScenePhase.inactive
}

/// A view under the launch's scene phase, as the app's window would have it.
private struct Launching<Content: View>: View {
    let launch: LaunchPhase
    @ViewBuilder let content: () -> Content

    var body: some View {
        content().environment(\.scenePhase, launch.phase)
    }
}

/// A finger held at one point of a window, as the drag UIKit would start from it.
@MainActor
private final class HeldFinger: NSObject, UIDragSession {
    private let point: CGPoint
    private let window: UIWindow
    var localContext: Any?
    let items: [UIDragItem] = []
    let allowsMoveOperation = true
    let isRestrictedToDraggingApplication = false

    init(at point: CGPoint, in window: UIWindow) {
        self.point = point
        self.window = window
    }

    func location(in view: UIView) -> CGPoint { view.convert(point, from: window) }
    func hasItemsConforming(toTypeIdentifiers _: [String]) -> Bool { false }
    func canLoadObjects(ofClass _: NSItemProviderReading.Type) -> Bool { false }
}

/// The Widgets side by side, each in the size iOS gives it on a 390 pt wide iPhone.
private struct WidgetSheet: View {
    struct Shown {
        let upcoming: WidgetContent<Components.Schemas.Upcoming>
        let requests: WidgetContent<Components.Schemas.MediaRequests>
        let storage: WidgetContent<Components.Schemas.Storage>
        let counts: WidgetContent<WidgetCounts>
    }

    enum Page: String, CaseIterable { case small, medium, large, empty, offline }

    let shown: Shown
    let page: Page

    var body: some View {
        VStack(spacing: 14) {
            switch page {
            case .small:
                HStack(spacing: 14) { upcoming(.systemSmall); requests(.systemSmall) }
                HStack(spacing: 14) { storage(.systemSmall); counts(.systemSmall) }
                locks(shown)
            case .medium:
                upcoming(.systemMedium)
                requests(.systemMedium)
                storage(.systemMedium)
                counts(.systemMedium)
            case .large:
                upcoming(.systemLarge)
                requests(.systemLarge)
            case .empty:
                HStack(spacing: 14) {
                    frame(.systemSmall) { UpcomingWidgetView(content: .notPaired, family: $0) }
                    frame(.systemSmall) { StorageWidgetView(content: .silent, family: $0) }
                }
                HStack(spacing: 14) {
                    frame(.systemSmall) { RequestsWidgetView(content: .read(.init(items: [], status: .notConfigured), offlineSince: nil), family: $0) }
                    frame(.systemSmall) { CountsWidgetView(content: .read(WidgetCounts(fixes: 0, requests: 0, alerts: 0), offlineSince: nil), family: $0) }
                }
                frame(.systemMedium) { UpcomingWidgetView(content: .read(.sample(.now), offlineSince: .now), family: $0) }
                frame(.systemSmall) { StorageWidgetView(content: .read(.sample(.now), offlineSince: .now), family: $0) }
            case .offline:
                locks(.init(
                    upcoming: .read(.sample(.now), offlineSince: .now), requests: .read(.sample(.now), offlineSince: .now),
                    storage: .read(.sample(.now), offlineSince: .now), counts: .read(.sample(.now), offlineSince: .now)
                ))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.background)
    }

    private func upcoming(_ family: WidgetFamily) -> some View { frame(family) { UpcomingWidgetView(content: shown.upcoming, family: $0) } }
    private func requests(_ family: WidgetFamily) -> some View { frame(family) { RequestsWidgetView(content: shown.requests, family: $0) } }
    private func storage(_ family: WidgetFamily) -> some View { frame(family) { StorageWidgetView(content: shown.storage, family: $0) } }
    private func counts(_ family: WidgetFamily) -> some View { frame(family) { CountsWidgetView(content: shown.counts, family: $0) } }

    private func frame(_ family: WidgetFamily, @ViewBuilder _ view: (WidgetFamily) -> some View) -> some View {
        view(family)
            .padding(16)
            .frame(width: family == .systemSmall ? 158 : 338, height: family == .systemLarge ? 354 : 158)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    @ViewBuilder private func locks(_ shown: Shown) -> some View {
        lockRow { UpcomingWidgetView(content: shown.upcoming, family: $0) }
        lockRow { RequestsWidgetView(content: shown.requests, family: $0) }
        lockRow { StorageWidgetView(content: shown.storage, family: $0) }
        lockRow { CountsWidgetView(content: shown.counts, family: $0) }
    }

    private func lockRow(@ViewBuilder _ view: (WidgetFamily) -> some View) -> some View {
        HStack(spacing: 14) {
            lock(.accessoryRectangular, view)
            lock(.accessoryCircular, view)
        }
    }

    private func lock(_ family: WidgetFamily, @ViewBuilder _ view: (WidgetFamily) -> some View) -> some View {
        view(family)
            .frame(width: family == .accessoryCircular ? 72 : 158, height: 72)
    }
}
