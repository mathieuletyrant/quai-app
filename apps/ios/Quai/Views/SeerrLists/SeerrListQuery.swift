import Foundation

typealias SeerrGenre = Components.Schemas.SeerrGenre
typealias SeerrGenres = Components.Schemas.SeerrGenres
typealias TitleKind = Components.Schemas.TitleKind

/// The order a Seerr list's titles are shown in (GLOSSARY: Seerr list).
enum SeerrListOrder: CaseIterable, Identifiable {
    case seerr, rating, releaseDate, title
    var id: Self { self }

    /// The orders a list offers: one of titles to come has none by rating, nobody having seen them.
    static func offered(for list: String) -> [SeerrListOrder] {
        isToCome(list) ? allCases.filter { $0 != .rating } : allCases
    }

    /// Whether a list is one of Seerr's own of titles not out yet.
    static func isToCome(_ list: String) -> Bool { ["upcomingMovies", "upcomingSeries"].contains(list) }

    /// Whether a list is a genre's titles: filtered by another one, few would be left to say what it is.
    static func isGenre(_ list: String) -> Bool { list.hasPrefix("movieGenre-") || list.hasPrefix("seriesGenre-") }

    /// In the menu. Trending and the admin's lists have an order of Seerr's own; its others are by popularity.
    func label(for list: String) -> String {
        switch self {
        case .seerr where list == "trending" || list.hasPrefix("custom-"): String(localized: "Seerr's order")
        case .seerr: String(localized: "Popularity")
        case .rating: String(localized: "Rating")
        case .releaseDate where Self.isToCome(list): String(localized: "Release date")
        case .releaseDate: String(localized: "Newest.titles", defaultValue: "Newest")
        case .title: String(localized: "Title")
        }
    }

    var systemImage: String {
        switch self {
        case .seerr: "flame"
        case .rating: "star"
        case .releaseDate: "calendar"
        case .title: "textformat"
        }
    }

    /// As Quai Home is asked it; nil for Seerr's own.
    var asked: Components.Schemas.SeerrListSort? {
        switch self {
        case .seerr: nil
        case .rating: .rating
        case .releaseDate: .releaseDate
        case .title: .title
        }
    }
}

/// How a Seerr list's screen shows its titles, a genre's, a studio's or a network's too: their order and the ones
/// it keeps. Quai Home sorts and filters over more than what is on screen; a kind and the titles not in
/// the library are kept here.
struct SeerrListQuery: Equatable {
    /// What Quai Home is asked: another one is another list, read from its first page.
    struct Asked: Hashable {
        var order = SeerrListOrder.seerr
        var genre: SeerrGenre?
        var rating = IdeaRating.any

        /// In another order than Seerr's, or some of the titles only.
        var isNarrowed: Bool { self != Asked() }
    }

    var asked = Asked()
    var kind = KindFilter.all
    var notInLibrary = false

    /// A filter beyond the kind is on: shown as a chip, a tap away from off.
    var hasChips: Bool { asked.genre != nil || asked.rating != .any || notInLibrary }

    /// Some of the titles only, a kind's included; not when they are only in another order.
    var isFiltered: Bool { hasChips || kind != .all }

    /// The titles kept among those read, each where it stands by `state`.
    func apply(_ titles: [SearchResult], state: (SearchResult) -> TitleState) -> [SearchResult] {
        kind.apply(titles).filter { title in
            guard notInLibrary else { return true }
            let state = state(title)
            return state != .available && state != .partial
        }
    }

    /// The genres to choose from, by name: those of the kinds the list has, or of the one picked. Movies and
    /// series share some.
    func genres(of genres: SeerrGenres?, for kinds: Set<TitleKind>) -> [SeerrGenre] {
        guard let genres else { return [] }
        let movies = kinds.contains(.movie) && kind != .series ? genres.movie : []
        let series = kinds.contains(.series) && kind != .movies ? genres.series : []
        var seen: Set<Int> = []
        return (movies + series).filter { seen.insert($0.id).inserted }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// With another kind: a genre it doesn't have (a movie's, for series) is let go.
    func choosing(_ kind: KindFilter, of genres: SeerrGenres?, for kinds: Set<TitleKind>) -> SeerrListQuery {
        var next = self
        next.kind = kind
        if let genre = asked.genre, !next.genres(of: genres, for: kinds).contains(where: { $0.id == genre.id }) {
            next.asked.genre = nil
        }
        return next
    }
}
