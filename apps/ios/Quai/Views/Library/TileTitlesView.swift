import SwiftUI

/// The titles a Library tile of the Home opens, on a screen of their own: the Library tab keeps the
/// order and the filter the iPhone chose there.
enum TileTitles: Hashable {
    case recentlyAdded, wanted, notOutYet

    var title: String {
        switch self {
        case .recentlyAdded: "Recently added"
        case .wanted: "Wanted"
        case .notOutYet: "Not out yet"
        }
    }

    /// The tile it opens from: Not out yet is the Wanted tile's line.
    var tile: HomeTile { self == .recentlyAdded ? .recentlyAdded : .wanted }

    /// The titles it keeps; Recently added keeps them all.
    var filter: LibraryFilter {
        switch self {
        case .recentlyAdded: .all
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
        case .recentlyAdded: "Nothing here yet"
        case .wanted: "Nothing missing"
        case .notOutYet: "Nothing to wait for"
        }
    }

    /// What that screen says under it.
    var emptyMessage: String {
        switch self {
        case .recentlyAdded: "Movies from Radarr and series from Sonarr show up here."
        case .wanted: "Every title that is out has its file."
        case .notOutYet: "Every monitored title is out."
        }
    }

    /// "12 titles", "1 title".
    static func count(_ titles: Int) -> String { titles == 1 ? "1 title" : "\(titles) titles" }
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

    private var items: [LibraryItem] { connection.library?.items ?? [] }
    private var shown: [LibraryItem] { memo.titles(shows.query(items, scope: scope)) }
    /// Its titles of both kinds: what the kinds are offered for.
    private var ofAnyKind: [LibraryItem] { items.filter(shows.filter.includes) }

    var body: some View {
        Screen {
            ScreenHeader(title: shows.title, subtitle: connection.library == nil ? nil : TileTitles.count(shown.count))
        } content: {
            if KindFilter.offered(for: ofAnyKind) { KindPicker(selection: $scope) }
            if let error = connection.failure(of: \.library) {
                MessageTile.failure("Can't load the library", error)
            }
            if connection.library != nil, shown.isEmpty {
                MessageTile(title: shows.emptyTitle, message: shows.emptyMessage, systemImage: "film.stack", color: Palette.accent)
            } else if connection.awaits(\.library) {
                ScreenLoading()
            } else {
                LibraryTitles(titles: shown, opening: $opening)
            }
        }
        .refreshable { await connection.loadLibrary() }
        .titleOpening($opening)
    }
}
