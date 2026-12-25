import Foundation
import Observation

/// One thing new in Quai, as What's new tells it (GLOSSARY: What's new).
struct Novelty: Identifiable, Equatable {
    /// Kept on the iPhone once seen: never changed, or it is told again.
    let id: String
    let systemImage: String
    let title: String
    /// One short sentence: what it does, and where.
    let line: String
    /// The first Quai Home that has it ("3.41.0"); nil when the app alone is enough. Before that one, it isn't told.
    var needsHome: String?
}

/// What's new: what the app tells after an update, and again from Settings.
struct WhatsNew {
    /// Add an item on top, in the same PR, with each feature worth opening the app for; never for a fix. One that
    /// changed `packages/domain` or `apps/home` too has `needsHome`, the release it ships in: the next minor.
    static let current = WhatsNew(novelties: [
        Novelty(
            id: "shareSheet",
            systemImage: "square.and.arrow.up",
            title: "Share a link to Quai",
            line: "From Instagram, TikTok, YouTube or Safari: Share, then Quai. Spotarr identifies the link and the titles it spots show right there.",
            needsHome: spottedHome
        ),
        Novelty(
            id: "spotted",
            systemImage: "sparkle.magnifyingglass",
            title: "Spotted",
            line: "The movies and series Spotarr found behind the links you sent it, on a Home tile: tap it to add one, or to send a link.",
            needsHome: spottedHome
        ),
        Novelty(
            id: "flowPlayers",
            systemImage: "tv",
            title: "A playback flow for whom, and where",
            line: "A playback flow follows the viewers and the players you choose: yours on the living room TV, not the tablet. In Settings → Flows; Viewers moved there.",
            needsHome: flowFollowsHome
        ),
        Novelty(
            id: "serviceTiles",
            systemImage: "square.grid.2x2",
            title: "A tile for each service",
            line: "Radarr, Jellyfin, your download client: each with its version and its figures, in its color. Add them from the tile gallery.",
            needsHome: serviceTilesHome
        ),
        Novelty(
            id: "todaysReleases",
            systemImage: "calendar.badge.clock",
            title: "Today's releases",
            line: "One notification a day with what's out, at the time you choose: Settings → Upcoming. It replaces the flow of that name.",
            needsHome: todaysReleasesHome
        ),
        Novelty(
            id: "downloaded",
            systemImage: "arrow.down.to.line",
            title: "Added to library, and Downloaded",
            line: "Two tiles on the Home: the titles you just added, with where each stands, and those whose files just arrived.",
            needsHome: "3.50.0"
        ),
        Novelty(
            id: "viewers",
            systemImage: "play.rectangle.on.rectangle",
            title: "What plays, and for whom",
            line: "A playback shows its poster, its player and its viewer, and you choose whose playbacks this iPhone follows.",
            needsHome: viewersHome
        ),
        Novelty(
            id: "downloadedEvent",
            systemImage: "tray.and.arrow.down.fill",
            title: "Importing, when it starts",
            line: "A download's Live Activity says Importing as soon as its download client has all of it. Downloaded is a new event for your own flows, in Settings.",
            needsHome: "3.50.0"
        ),
        Novelty(
            id: "tileGallery",
            systemImage: "plus.square.on.square",
            title: "Tile gallery",
            line: "Every tile with each of its views, to add to a board: Upcoming as a list and as a calendar side by side, Storage as its last 7 days or as what fills it. Long-press a tile, then Add a Tile."
        ),
        Novelty(
            id: "transferReadings",
            systemImage: "chart.bar.xaxis",
            title: "A day of transfers",
            line: "The Transfers tile draws the last 24 hours, hour by hour: what was sent and what was taken. Its speeds alone are another tile, in the gallery.",
            needsHome: "3.50.0"
        ),
        Novelty(
            id: "maintainerr",
            systemImage: "trash",
            title: "Maintainerr",
            line: "What Maintainerr's collections are about to delete is in To fix and Upcoming. Keep excludes a title from its rules.",
            needsHome: "3.49.0"
        ),
        Novelty(
            id: "torrentSwipes",
            systemImage: "hand.draw",
            title: "Swipe a torrent",
            line: "In Transfers, a swipe right pauses or resumes a torrent, a swipe left removes it. A long press offers both.",
            needsHome: torrentsHome
        ),
        Novelty(
            id: "editTitle",
            systemImage: "slider.horizontal.3",
            title: "Edit a title",
            line: "A title's page changes its quality profile, folder and tags, and a series' type. Tags and type are chosen when adding too.",
            needsHome: "3.48.0"
        ),
        Novelty(
            id: "addMonitorAndSearch",
            systemImage: "switch.2",
            title: "Add with Monitor and Search",
            line: "The add sheet has Radarr's and Sonarr's two settings: Monitor, and Search now, Interactive search or None.",
            needsHome: "3.47.0"
        ),
        Novelty(
            id: "monitorSwitch",
            systemImage: "eye",
            title: "Monitor, on or off",
            line: "A title's page has a Monitor switch; a series one for each season and episode, and for its next seasons.",
            needsHome: "3.47.0"
        ),
        Novelty(
            id: "torrents",
            systemImage: "arrow.up.arrow.down",
            title: "Every torrent, live",
            line: "Tap the Transfers tile: what each torrent takes and sends now. Swipe one to pause, resume or remove it.",
            needsHome: torrentsHome
        ),
        Novelty(
            id: "titleLink",
            systemImage: "link",
            title: "Open a title from another app",
            line: "A link opens a movie or a series in Quai, to add it: quai://movie/ and its TMDB id, quai://series/ and its TVDB id."
        ),
        Novelty(
            id: "addForInteractiveSearch",
            systemImage: "list.bullet",
            title: "Add, and pick the release",
            line: "Adding a title now offers Interactive search: nothing is searched, its releases open to pick from.",
            needsHome: "3.46.0"
        ),
        Novelty(
            id: "openApprovedRequest",
            systemImage: "checkmark.seal",
            title: "From a request to its release",
            line: "A request you approve stays in Requests with Open: its title's page, Interactive search included."
        ),
        Novelty(
            id: "removeFromLiveNow",
            systemImage: "minus.circle",
            title: "Clear what's stuck in Live now",
            line: "Long-press a title on its way in Live now to remove it from this iPhone.",
            needsHome: "3.46.0"
        ),
        Novelty(
            id: "deleteSeason",
            systemImage: "trash",
            title: "Delete a season you watched",
            line: "A series' page deletes one season's files and keeps the rest; Monitor brings it back.",
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "boards",
            systemImage: "rectangle.on.rectangle",
            title: "Boards on the Home",
            line: "Long-press a tile to move it to a new board, then swipe left or right between your boards.",
            needsHome: boardsHome
        ),
        Novelty(
            id: "transfersTile",
            systemImage: "arrow.up.arrow.down",
            title: "Your speeds, live",
            line: "A Transfers tile on the Home follows what your download clients take and send, every few seconds.",
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "keepAfterAll",
            systemImage: "arrow.uturn.backward",
            title: "Change your mind",
            line: "A deletion let go waits under To fix, to keep it after all. In Upcoming, a tap opens its title.",
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "silo",
            systemImage: "play.tv.fill",
            title: "Silo, beside Jellyfin and Plex",
            line: "What plays on Silo, Play/Pause and Stop from the Lock Screen, ready to watch, and For you.",
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "trackerDownloads",
            systemImage: "arrow.down.to.line",
            title: "What each tracker gave you",
            line: "Trackers counts each tracker's downloads, what they still owe, and the ones that cost its ratio most.",
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "pickForLater",
            systemImage: "hand.point.up.left.fill",
            title: "Add now, pick the release",
            line: "A movie added for later offers Interactive search on its page: no search of Radarr's own.",
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "addWithoutSeerr",
            systemImage: "magnifyingglass",
            title: "Search and add without Seerr",
            line: "Search finds titles in Radarr and Sonarr, and adds them with the profile and folder you pick.",
            needsHome: "3.42.0"
        ),
        Novelty(
            id: "interactiveSearch",
            systemImage: "list.bullet",
            title: "Pick the release yourself",
            line: "Interactive search, on a title's page, lists what the indexers have for what's missing.",
            needsHome: "3.41.0"
        ),
        Novelty(
            id: "indexerStates",
            systemImage: "arrow.up.arrow.down",
            title: "Every indexer, at a glance",
            line: "Trackers shows which of Prowlarr's indexers work, the public ones too, and tests a failing one again.",
            needsHome: "3.41.0"
        ),
        Novelty(
            id: "subtitles",
            systemImage: "captions.bubble.fill",
            title: "Subtitles at a glance",
            line: "With Bazarr, a title's page shows its subtitles and the ones missing.",
            needsHome: "3.41.0"
        ),
        Novelty(
            id: "themes",
            systemImage: "paintpalette.fill",
            title: "Make it yours",
            line: "Six themes, or any color you pick, in Settings → Theme."
        ),
    ])

    /// More would be a page to read, not a glance.
    static let most = 4

    /// The latest first.
    let novelties: [Novelty]

    /// The ones that work in this home, the latest first. `homeVersion` nil: Quai Home didn't say, so only the app's own.
    func available(homeVersion: String?) -> [Novelty] {
        novelties.filter { Self.home(homeVersion, has: $0.needsHome) }
    }

    /// What Settings opens: the latest, seen or not.
    func latest(homeVersion: String?) -> [Novelty] {
        Array(available(homeVersion: homeVersion).prefix(Self.most))
    }

    /// What opens by itself: the latest not seen yet, one alone with the one before it. Empty when there is none.
    func unseen(homeVersion: String?, seen: Set<String>) -> [Novelty] {
        let available = available(homeVersion: homeVersion)
        let unseen = available.filter { !seen.contains($0.id) }
        if unseen.count == 1, let alone = available.firstIndex(where: { $0 == unseen.first }) {
            return Array(available[alone...].prefix(2))
        }
        return Array(unseen.prefix(Self.most))
    }

    /// The first Quai Home that keeps an iPhone's boards.
    static let boardsHome = "3.45.0"
    /// The first Quai Home that lists its download clients' torrents, for Transfers.
    static let torrentsHome = "3.46.0"
    /// The first Quai Home that says who plays a title and keeps the viewers an iPhone follows.
    static let viewersHome = "3.50.0"
    /// The first Quai Home that keeps the viewers and the players a playback flow follows.
    static let flowFollowsHome = "3.52.0"
    /// The first Quai Home that says each service's version and figures, for its service tile.
    static let serviceTilesHome = "3.51.0"
    /// The first Quai Home that notifies today's releases.
    static let todaysReleasesHome = "3.50.0"
    /// The first Quai Home that reads what Spotarr spotted.
    static let spottedHome = "3.53.0"

    /// Whether a Quai Home on `version` has what came with `needed`. A build that isn't a release ("dev") has it all.
    static func home(_ version: String?, has needed: String?) -> Bool {
        guard let needed = needed.flatMap(releaseNumbers) else { return true }
        guard let version else { return false }
        guard let running = releaseNumbers(version) else { return true }
        return !running.lexicographicallyPrecedes(needed)
    }

    /// "3.41.0" or "v3.41.0" as its three numbers, as `packages/domain/src/Version.ts` reads them; nil for anything else.
    private static func releaseNumbers(_ version: String) -> [Int]? {
        let parts = version.trimmingPrefix("v").split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
        let numbers = parts.compactMap(\.self)
        return parts.count == 3 && numbers.count == 3 ? numbers : nil
    }
}

/// The novelties this iPhone has seen, kept on it.
struct SeenNovelties {
    static let storageKey = "seenNovelties"
    let defaults: UserDefaults

    /// Nil on an iPhone where What's new never had its say: a first install, or an app from before it.
    var ids: Set<String>? { defaults.stringArray(forKey: Self.storageKey).map(Set.init) }

    func add(_ novelties: [Novelty]) {
        defaults.set((ids ?? []).union(novelties.map(\.id)).sorted(), forKey: Self.storageKey)
    }
}

/// When What's new opens by itself: once, at a launch, when there is something this iPhone hasn't seen and nothing
/// else is being opened. A launch that isn't the moment leaves it for the next one.
@MainActor @Observable
final class WhatsNewOpening {
    var isShown = false
    /// What it shows, still there while it closes.
    private(set) var shown: [Novelty] = []
    private var givesWay = false
    @ObservationIgnored private var told: [Novelty] = []
    private let whatsNew: WhatsNew
    private let seen: SeenNovelties
    /// How long Quai Home has to say its version: later, the app is already being used.
    private let patience: Duration

    init(_ whatsNew: WhatsNew = .current, seen: SeenNovelties = SeenNovelties(defaults: .standard), patience: Duration = .seconds(5)) {
        self.whatsNew = whatsNew
        self.seen = seen
        self.patience = patience
    }

    /// At the app's launch. Not paired yet, nothing is new: an iPhone that never had Quai has seen it all, and one
    /// that pairs again is told at its next launch.
    func launched(isPaired: Bool, homeVersion: () async -> String?) async {
        guard isPaired else {
            if seen.ids == nil { seen.add(whatsNew.novelties) }
            return
        }
        let asked = ContinuousClock.now
        guard let version = await homeVersion(), ContinuousClock.now - asked <= patience, !givesWay else { return }
        let unseen = whatsNew.unseen(homeVersion: version, seen: seen.ids ?? [])
        guard !unseen.isEmpty else { return }
        // The older ones a long absence skipped are over too: they don't come back one launch at a time.
        told = whatsNew.available(homeVersion: version)
        shown = unseen
        isShown = true
    }

    /// A notification, a link, a Live Activity or a tab is being opened: it comes first.
    func giveWay() {
        givesWay = true
        isShown = false
    }

    /// Closed: seen, unless something else closed it.
    func closed() {
        if !givesWay { seen.add(told) }
    }
}
