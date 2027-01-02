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
            id: "releasePage",
            systemImage: "doc.text.magnifyingglass",
            title: String(localized: "A release's page"),
            line: String(localized: "In Interactive search, tap a release for all about it: freeleech, its group, and a link to its page on the tracker."),
            needsHome: releasePageHome
        ),
        Novelty(
            id: "jobStages",
            systemImage: "shippingbox",
            title: String(localized: "Usenet processing"),
            line: String(localized: "Follow jobs in Transfers while SABnzbd or NZBGet verifies, repairs, unpacks and moves their files."),
            needsHome: jobStagesHome
        ),
        Novelty(
            id: "instances",
            systemImage: "square.on.square",
            title: String(localized: "Two qBittorrents, or more"),
            line: String(localized: "A second download client of the same kind, a seedbox say: add it on Quai Home's Services page, and it has its own name here."),
            needsHome: instancesHome
        ),
        Novelty(
            id: "collectionsTile",
            systemImage: "square.stack.fill",
            title: String(localized: "Collections, on the Home"),
            line: String(localized: "Those you haven't completed, the movie you miss that came out last first. Add the Collections tile from the tile gallery."),
            needsHome: collectionsHome
        ),
        Novelty(
            id: "collections",
            systemImage: "square.stack.fill",
            title: String(localized: "A movie's collection"),
            line: String(localized: "With Seerr, a movie's page shows the others of its collection: add or request those you miss, together."),
            needsHome: collectionsHome
        ),
        Novelty(
            id: "seerrGenres",
            systemImage: "theatermasks.fill",
            title: String(localized: "Genres, in Search"),
            line: String(localized: "Seerr's movie and series genres, at the top of the Search tab: each opens its titles."),
            needsHome: narrowedSeerrListsHome
        ),
        Novelty(
            id: "narrowedSeerrLists",
            systemImage: "line.3.horizontal.decrease",
            title: String(localized: "Sort and filter Seerr's lists"),
            line: String(localized: "Netflix, A24, Trending: each list, studio and network by rating or release date, by genre, or without what you have."),
            needsHome: narrowedSeerrListsHome
        ),
        Novelty(
            id: "replaceFile",
            systemImage: "arrow.triangle.2.circlepath",
            title: String(localized: "Replace a file"),
            line: String(localized: "A movie or an episode already on disk has Interactive search too, and its page says its file's name."),
            needsHome: titleFilesHome
        ),
        Novelty(
            id: "playbacks",
            systemImage: "play.fill",
            title: String(localized: "Everything that plays"),
            line: String(localized: "The Activity tab and Live now show every playback, its quality and whether it is transcoded. A flow's viewers and players choose its Live Activities alone."),
            needsHome: playbacksHome
        ),
        Novelty(
            id: "tileChoices",
            systemImage: "checklist",
            title: String(localized: "Choose what a tile shows"),
            line: String(localized: "Long-press the Machine or the Trackers tile and uncheck what you can do without. Machine has the temperature now."),
            needsHome: tileChoicesHome
        ),
        Novelty(
            id: "restart",
            systemImage: "arrow.clockwise",
            title: String(localized: "Restart a service"),
            line: String(localized: "A service's menu on the Services screen restarts its container, once Quai Home is given Docker. A service down alert has it too."),
            needsHome: restartHome
        ),
        Novelty(
            id: "screensMenu",
            systemImage: "list.bullet",
            title: String(localized: "Every screen, without its tile"),
            line: String(localized: "The menu beside the Home's title opens Transfers, Storage, Trackers and the others, whatever tiles you keep.")
        ),
        Novelty(
            id: "widgets",
            systemImage: "square.text.square",
            title: String(localized: "Widgets"),
            line: String(localized: "Upcoming, Requests, Storage and what needs you, on the Home Screen and the Lock Screen. Approve a request without opening Quai.")
        ),
        Novelty(
            id: "studiosAndNetworks",
            systemImage: "building.2",
            title: String(localized: "Studios and networks, in Search"),
            line: String(localized: "Disney, A24, Netflix, HBO: tap a logo on the Search tab to see its titles, and which ones you have."),
            needsHome: seerrLogosHome
        ),
        Novelty(
            id: "machineTile",
            systemImage: "cpu",
            title: String(localized: "Your machine on the Home"),
            line: String(localized: "The processor, the memory and the network of the machine Quai Home runs on, now and over the last 24 hours. Add the Machine tile from the tile gallery."),
            needsHome: machineHome
        ),
        Novelty(
            id: "usenet",
            systemImage: "arrow.down",
            title: String(localized: "Usenet downloads, with SABnzbd or NZBGet"),
            line: String(localized: "A download SABnzbd or NZBGet takes shows its progress on its Live Activity, and its speed in Transfers. Add yours on the console's Services page."),
            needsHome: usenetHome
        ),
        Novelty(
            id: "seerrLists",
            systemImage: "sparkles",
            title: String(localized: "Seerr's lists"),
            line: String(localized: "Trending, Popular, Upcoming and the lists you made in Seerr: each a Home tile, and all of them on the Search tab before you type."),
            needsHome: seerrListsHome
        ),
        Novelty(
            id: "french",
            systemImage: "globe",
            title: String(localized: "Quai in French"),
            line: String(localized: "Quai follows your iPhone's language, English or French. For Quai alone: iPhone Settings → Apps → Quai → Language."),
            needsHome: languageHome
        ),
        Novelty(
            id: "shareSheet",
            systemImage: "square.and.arrow.up",
            title: String(localized: "Share a link to Quai"),
            line: String(localized: "From Instagram, TikTok, YouTube or Safari: Share, then Quai. Spotarr identifies the link and the titles it spots show right there."),
            needsHome: spottedHome
        ),
        Novelty(
            id: "spotted",
            systemImage: "sparkle.magnifyingglass",
            title: String(localized: "Spotted"),
            line: String(localized: "The movies and series Spotarr found behind the links you sent it, on a Home tile: tap it to add one, or to send a link."),
            needsHome: spottedHome
        ),
        Novelty(
            id: "flowPlayers",
            systemImage: "tv",
            title: String(localized: "A playback flow for whom, and where"),
            line: String(localized: "A playback flow follows the viewers and the players you choose: yours on the living room TV, not the tablet. In Settings → Flows; Viewers moved there."),
            needsHome: flowFollowsHome
        ),
        Novelty(
            id: "serviceTiles",
            systemImage: "square.grid.2x2",
            title: String(localized: "A tile for each service"),
            line: String(localized: "Radarr, Jellyfin, your download client: each with its version and its figures, in its color. Add them from the tile gallery."),
            needsHome: serviceTilesHome
        ),
        Novelty(
            id: "todaysReleases",
            systemImage: "calendar.badge.clock",
            title: String(localized: "Today's releases"),
            line: String(localized: "One notification a day with what's out, at the time you choose: Settings → Upcoming. It replaces the flow of that name."),
            needsHome: todaysReleasesHome
        ),
        Novelty(
            id: "downloaded",
            systemImage: "arrow.down.to.line",
            title: String(localized: "Added to library, and Downloaded"),
            line: String(localized: "Two tiles on the Home: the titles you just added, with where each stands, and those whose files just arrived."),
            needsHome: "3.50.0"
        ),
        Novelty(
            id: "viewers",
            systemImage: "play.rectangle.on.rectangle",
            title: String(localized: "What plays, and for whom"),
            line: String(localized: "A playback shows its poster, its player and its viewer, and you choose whose playbacks this iPhone follows."),
            needsHome: viewersHome
        ),
        Novelty(
            id: "downloadedEvent",
            systemImage: "tray.and.arrow.down.fill",
            title: String(localized: "Importing, when it starts"),
            line: String(localized: "A download's Live Activity says Importing as soon as its download client has all of it. Downloaded is a new event for your own flows, in Settings."),
            needsHome: "3.50.0"
        ),
        Novelty(
            id: "tileGallery",
            systemImage: "plus.square.on.square",
            title: String(localized: "Tile gallery"),
            line: String(localized: "Every tile with each of its views, to add to a board: Upcoming as a list and as a calendar side by side, Storage as its last 7 days or as what fills it. Long-press a tile, then Add a Tile.")
        ),
        Novelty(
            id: "transferReadings",
            systemImage: "chart.bar.xaxis",
            title: String(localized: "A day of transfers"),
            line: String(localized: "The Transfers tile draws the last 24 hours, hour by hour: what was sent and what was taken. Its speeds alone are another tile, in the gallery."),
            needsHome: "3.50.0"
        ),
        Novelty(
            id: "maintainerr",
            systemImage: "trash",
            title: String(localized: "Maintainerr"),
            line: String(localized: "What Maintainerr's collections are about to delete is in To fix and Upcoming. Keep excludes a title from its rules."),
            needsHome: "3.49.0"
        ),
        Novelty(
            id: "torrentSwipes",
            systemImage: "hand.draw",
            title: String(localized: "Swipe a torrent"),
            line: String(localized: "In Transfers, a swipe right pauses or resumes a torrent, a swipe left removes it. A long press offers both."),
            needsHome: torrentsHome
        ),
        Novelty(
            id: "editTitle",
            systemImage: "slider.horizontal.3",
            title: String(localized: "Edit a title"),
            line: String(localized: "A title's page changes its quality profile, folder and tags, and a series' type. Tags and type are chosen when adding too."),
            needsHome: "3.48.0"
        ),
        Novelty(
            id: "addMonitorAndSearch",
            systemImage: "switch.2",
            title: String(localized: "Add with Monitor and Search"),
            line: String(localized: "The add sheet has Radarr's and Sonarr's two settings: Monitor, and Search now, Interactive search or None."),
            needsHome: "3.47.0"
        ),
        Novelty(
            id: "monitorSwitch",
            systemImage: "eye",
            title: String(localized: "Monitor, on or off"),
            line: String(localized: "A title's page has a Monitor switch; a series one for each season and episode, and for its next seasons."),
            needsHome: "3.47.0"
        ),
        Novelty(
            id: "torrents",
            systemImage: "arrow.up.arrow.down",
            title: String(localized: "Every torrent, live"),
            line: String(localized: "Tap the Transfers tile: what each torrent takes and sends now. Swipe one to pause, resume or remove it."),
            needsHome: torrentsHome
        ),
        Novelty(
            id: "titleLink",
            systemImage: "link",
            title: String(localized: "Open a title from another app"),
            line: String(localized: "A link opens a movie or a series in Quai, to add it: quai://movie/ and its TMDB id, quai://series/ and its TVDB id.")
        ),
        Novelty(
            id: "addForInteractiveSearch",
            systemImage: "list.bullet",
            title: String(localized: "Add, and pick the release"),
            line: String(localized: "Adding a title now offers Interactive search: nothing is searched, its releases open to pick from."),
            needsHome: "3.46.0"
        ),
        Novelty(
            id: "openApprovedRequest",
            systemImage: "checkmark.seal",
            title: String(localized: "From a request to its release"),
            line: String(localized: "A request you approve stays in Requests with Open: its title's page, Interactive search included.")
        ),
        Novelty(
            id: "removeFromLiveNow",
            systemImage: "minus.circle",
            title: String(localized: "Clear what's stuck in Live now"),
            line: String(localized: "Long-press a title on its way in Live now to remove it from this iPhone."),
            needsHome: "3.46.0"
        ),
        Novelty(
            id: "deleteSeason",
            systemImage: "trash",
            title: String(localized: "Delete a season you watched"),
            line: String(localized: "A series' page deletes one season's files and keeps the rest; Monitor brings it back."),
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "boards",
            systemImage: "rectangle.on.rectangle",
            title: String(localized: "Boards on the Home"),
            line: String(localized: "Long-press a tile to move it to a new board, then swipe left or right between your boards."),
            needsHome: boardsHome
        ),
        Novelty(
            id: "transfersTile",
            systemImage: "arrow.up.arrow.down",
            title: String(localized: "Your speeds, live"),
            line: String(localized: "A Transfers tile on the Home follows what your download clients take and send, every few seconds."),
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "keepAfterAll",
            systemImage: "arrow.uturn.backward",
            title: String(localized: "Change your mind"),
            line: String(localized: "A deletion let go waits under To fix, to keep it after all. In Upcoming, a tap opens its title."),
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "silo",
            systemImage: "play.tv.fill",
            title: String(localized: "Silo, beside Jellyfin and Plex"),
            line: String(localized: "What plays on Silo, Play/Pause and Stop from the Lock Screen, ready to watch, and For you."),
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "trackerDownloads",
            systemImage: "arrow.down.to.line",
            title: String(localized: "What each tracker gave you"),
            line: String(localized: "Trackers counts each tracker's downloads, what they still owe, and the ones that cost its ratio most."),
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "pickForLater",
            systemImage: "hand.point.up.left.fill",
            title: String(localized: "Add now, pick the release"),
            line: String(localized: "A movie added for later offers Interactive search on its page: no search of Radarr's own."),
            needsHome: "3.45.0"
        ),
        Novelty(
            id: "addWithoutSeerr",
            systemImage: "magnifyingglass",
            title: String(localized: "Search and add without Seerr"),
            line: String(localized: "Search finds titles in Radarr and Sonarr, and adds them with the profile and folder you pick."),
            needsHome: "3.42.0"
        ),
        Novelty(
            id: "interactiveSearch",
            systemImage: "list.bullet",
            title: String(localized: "Pick the release yourself"),
            line: String(localized: "Interactive search, on a title's page, lists what the indexers have for what's missing."),
            needsHome: "3.41.0"
        ),
        Novelty(
            id: "indexerStates",
            systemImage: "arrow.up.arrow.down",
            title: String(localized: "Every indexer, at a glance"),
            line: String(localized: "Trackers shows which of Prowlarr's indexers work, the public ones too, and tests a failing one again."),
            needsHome: "3.41.0"
        ),
        Novelty(
            id: "subtitles",
            systemImage: "captions.bubble.fill",
            title: String(localized: "Subtitles at a glance"),
            line: String(localized: "With Bazarr, a title's page shows its subtitles and the ones missing."),
            needsHome: "3.41.0"
        ),
        Novelty(
            id: "themes",
            systemImage: "paintpalette.fill",
            title: String(localized: "Make it yours"),
            line: String(localized: "Six themes, or any color you pick, in Settings → Theme.")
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
    /// The first Quai Home that writes its notifications, its Live Activities and its answers in an iPhone's language.
    static let languageHome = "3.55.0"
    /// The first Quai Home that reads Seerr's lists, and keeps an iPhone's extra large tiles.
    static let seerrListsHome = "3.55.0"
    /// The first Quai Home that has Seerr's studios and networks.
    static let seerrLogosHome = "3.56.0"
    /// The first Quai Home that reads the Usenet download clients, SABnzbd and NZBGet.
    static let usenetHome = "3.56.0"
    /// The first Quai Home that reads the machine it runs on.
    static let machineHome = "3.56.0"
    /// The first Quai Home that keeps what an iPhone took off a tile, and reads its machine's temperature.
    static let tileChoicesHome = "3.57.0"
    /// The first Quai Home that finds the services' containers and restarts one.
    static let restartHome = "3.57.0"

    /// The first Quai Home that lists everything that plays.
    static let playbacksHome = "3.58.0"
    /// The first Quai Home that names a title's files, and replaces one by the release picked.
    static let titleFilesHome = "3.58.0"
    /// The first Quai Home that sorts and filters Seerr's lists, and has its genres.
    static let narrowedSeerrListsHome = "3.59.0"
    /// The first Quai Home that reads the collection a movie is part of, and lists those with a movie missing.
    static let collectionsHome = "3.60.0"
    /// The first Quai Home that has several download clients of the same service.
    static let instancesHome = "3.61.0"
    /// The first Quai Home that can leave a deleted title in Seerr.
    static let keepInSeerrHome = "3.62.0"
    /// The first Quai Home that lists Usenet jobs being processed.
    static let jobStagesHome = "3.63.0"
    /// The first Quai Home that gives a release's page on its indexer's site.
    static let releasePageHome = "3.64.0"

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
