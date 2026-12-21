import Foundation

/// `quai://movie/603`, `quai://series/371980`: one title, named by the id Radarr (TMDB) or Sonarr
/// (TVDB) knows it by, opened from another app or a shortcut (GLOSSARY: Title link).
struct TitleLink: Equatable {
    var kind: Components.Schemas.TitleKind
    /// A movie's TMDB id, a series' TVDB id.
    var id: Int
    /// Tells two taps on the same link apart, so the second one opens the title again.
    var opening = UUID()

    init?(_ url: URL) {
        guard url.scheme == "quai", let kind = url.host().flatMap(Components.Schemas.TitleKind.init(rawValue:)) else { return nil }
        // Digits only: `Int` alone would take "+603", and a template its app left unfilled is no id.
        let named = url.path().dropFirst()
        guard !named.isEmpty, named.allSatisfy(\.isASCII), named.allSatisfy(\.isNumber), let id = Int(named), id > 0 else { return nil }
        self.kind = kind
        self.id = id
    }

    /// What the Search is asked: Radarr's and Sonarr's lookups take an id for a name.
    var searchText: String {
        kind == .movie ? "tmdb:\(id)" : "tvdb:\(id)"
    }

    /// The title it names among what that search found. Both services answer: Sonarr has a series
    /// for a movie's TMDB number too, so the kind decides.
    func title(among results: [SearchResult]) -> SearchResult? {
        results.first { $0.kind == kind && (kind == .movie ? $0.tmdbId : $0.tvdbId) == id }
    }
}
