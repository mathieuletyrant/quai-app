import SwiftUI

/// The titles a Library tile of the Home opens, on a screen of their own: the Library tab keeps the
/// order and the filter the iPhone chose there.
enum TileTitles: Hashable {
    case addedToLibrary, downloaded, wanted, notOutYet

    var title: String {
        switch self {
        case .addedToLibrary: String(localized: "Added to library")
        case .downloaded: String(localized: "Downloaded")
        case .wanted: String(localized: "Wanted")
        case .notOutYet: String(localized: "Not out yet")
        }
    }

    /// The tile it opens from: Not out yet is the Wanted tile's line.
    var tile: HomeTile {
        switch self {
        case .addedToLibrary: .addedToLibrary
        case .downloaded: .downloaded
        case .wanted, .notOutYet: .wanted
        }
    }

    /// The titles it keeps; Added to library keeps them all, and Downloaded those it is given (`DownloadedItem`).
    var filter: LibraryFilter {
        switch self {
        case .addedToLibrary, .downloaded: .all
        case .wanted: .wanted
        case .notOutYet: .notOutYet
        }
    }

    /// Its titles of a kind, newest first, whatever the Library's own order.
    func query(_ items: [LibraryItem], scope: KindFilter) -> LibraryShown.Query {
        .init(items: items, scope: scope, filter: filter, sort: .recent, search: "")
    }

    /// The title of its screen with nothing to show.
    var emptyTitle: String {
        switch self {
        case .addedToLibrary: String(localized: "Nothing here yet")
        case .downloaded: String(localized: "Nothing downloaded lately")
        case .wanted: String(localized: "Nothing missing")
        case .notOutYet: String(localized: "Nothing to wait for")
        }
    }

    /// What that screen says under it.
    var emptyMessage: String {
        switch self {
        case .addedToLibrary: String(localized: "Movies from Radarr and series from Sonarr show up here.")
        case .downloaded: String(localized: "Titles show up here once their files arrive.")
        case .wanted: String(localized: "Every title that is out has its file.")
        case .notOutYet: String(localized: "Every monitored title is out.")
        }
    }

    /// "12 titles", "1 title".
    static func count(_ titles: Int) -> String { String(localized: "\(titles) titles") }
}

/// A Library tile's titles, opened from the Home: newest first, as the Library shows its own
/// (posters, small posters or cards), each opening its page.
struct TileTitlesView: View {
    let shows: TileTitles
    @Environment(Connection.self) private var connection
    @State private var scope = KindFilter.all
    @State private var opening = TitleOpening()
    /// The titles shown, worked out once for each change rather than at each drawing.
    @State private var memo = LibraryShown()
    @State private var highlights = HighlightsShown()

    private var items: [LibraryItem] { connection.library?.items ?? [] }
    /// The titles downloaded, last arrived first; none on another tile's screen.
    private var downloaded: [DownloadedItem] {
        shows == .downloaded ? highlights.of(items, downloaded: connection.downloaded?.items ?? []).downloaded : []
    }
    private var shown: [LibraryItem] {
        shows == .downloaded ? scope.apply(downloaded.map(\.item)) : memo.titles(shows.query(items, scope: scope))
    }
    /// Its titles of both kinds: what the kinds are offered for.
    private var ofAnyKind: [LibraryItem] {
        shows == .downloaded ? downloaded.map(\.item) : items.filter(shows.filter.includes)
    }
    private var isRead: Bool { connection.library != nil && (shows != .downloaded || connection.downloaded != nil) }
    /// The services whose titles downloaded are missing: they didn't answer. None on another tile's screen.
    private var unavailable: [Components.Schemas.LibraryService] {
        shows == .downloaded ? connection.downloaded?.unavailable ?? [] : []
    }
    /// What came and when, under each title downloaded; empty on another tile's screen.
    private var arrivals: [LibraryItem.ID: String] {
        Dictionary(downloaded.map { ($0.id, $0.arrival()) }, uniquingKeysWith: { first, _ in first })
    }

    var body: some View {
        Screen {
            ScreenHeader(title: shows.title, subtitle: !isRead ? nil : TileTitles.count(shown.count))
        } content: {
            if KindFilter.offered(for: ofAnyKind) { KindPicker(selection: $scope) }
            if let error = connection.failure(of: \.library) {
                MessageTile.failure(String(localized: "Can't load the library"), error)
            }
            if shows == .downloaded, let error = connection.failure(of: \.downloaded) {
                MessageTile.failure(String(localized: "Can't load what was downloaded"), error)
            }
            if !unavailable.isEmpty { ScreenNote(unavailable.titlesMissing) }
            if isRead, shown.isEmpty {
                // Nothing to say of what arrived while a service didn't answer: the note above says it.
                if unavailable.isEmpty {
                    MessageTile(title: shows.emptyTitle, message: shows.emptyMessage, systemImage: "film.stack", color: Palette.accent)
                }
            } else if connection.awaits(\.library) || (shows == .downloaded && connection.awaits(\.downloaded)) {
                ScreenLoading()
            } else {
                LibraryTitles(titles: shown, captions: arrivals, opening: $opening)
            }
        }
        .refreshable {
            async let library: Void = connection.loadLibrary(now: true)
            if shows == .downloaded { await connection.loadDownloaded() }
            await library
        }
        .titleOpening($opening)
    }
}
