import SwiftUI

typealias SearchResult = Components.Schemas.SearchResult
typealias TitleState = Components.Schemas.TitleState
typealias SeasonChoice = Components.Schemas.SeasonChoice

extension SearchResult: Identifiable {
    /// By its TMDB id; a series Sonarr links to none, by its TVDB id.
    var id: String {
        if let tmdbId { return "\(kind.rawValue):\(tmdbId)" }
        return "\(kind.rawValue):tvdb:\(tvdbId ?? 0)"
    }

    /// "Movie · 2021"
    var facts: String {
        var parts = [kind == .movie ? "Movie" : "Series"]
        if let year { parts.append(String(year)) }
        return parts.joined(separator: " · ")
    }

    /// Its page's: "Series · 2024 · 1h 00m · HBO".
    var pageFacts: String {
        ([facts, Format.runtime(runtimeMinutes), network] as [String?]).compactMap(\.self).joined(separator: " · ")
    }

    /// The same title in Radarr or Sonarr, by its TMDB id, or a series' TVDB id (Sonarr may not
    /// know its TMDB id).
    func match(in library: Components.Schemas.Library?) -> LibraryItem? {
        library?.items.first { item in
            guard item.kind.rawValue == kind.rawValue else { return false }
            if let tmdbId, item.tmdbId == tmdbId { return true }
            if let tvdbId, item.tvdbId == tvdbId { return true }
            return false
        }
    }

    /// Its button: none for a title this iPhone would request that Seerr can't name (no TMDB id).
    func button(_ state: TitleState, requests: Bool) -> RequestButton? {
        requests && tmdbId == nil ? nil : state.requestButton(for: kind)
    }
}

extension LibraryItem {
    /// A series of the library as the add flow takes it, to add or request more of its seasons.
    /// Nil for a movie, or a series without an id. Sonarr's TMDB id of 0 (it links none) is left
    /// out: Seerr can't name it, Sonarr adds it by its TVDB id.
    var moreSeasons: SearchResult? {
        let linked = tmdbId.flatMap { $0 > 0 ? $0 : nil }
        guard kind == .series, linked != nil || tvdbId != nil else { return nil }
        return SearchResult(kind: .series, tmdbId: linked, tvdbId: tvdbId, title: title, year: year, posterUrl: posterUrl, overview: overview, state: .partial)
    }
}

/// The button a search result offers: add (or request) the title, or more seasons of a series.
enum RequestButton {
    case request
    case moreSeasons

    /// "Add", "Request more seasons": an iPhone that requests through Seerr requests.
    func label(requests: Bool, short: Bool = false) -> String {
        switch self {
        case .request: requests ? "Request" : "Add"
        case .moreSeasons: short ? "More" : (requests ? "Request more seasons" : "Add more seasons")
        }
    }
}

extension TitleState {
    /// A series partly in the library can still get the others: the season picker says which. A
    /// title waiting for approval in Seerr (approved in Requests), or in the library, has none.
    func requestButton(for kind: Components.Schemas.TitleKind) -> RequestButton? {
        switch self {
        case .requestable: .request
        case .partial: kind == .series ? .moreSeasons : nil
        case .requested, .available: nil
        }
    }

    /// "In library", "Partly in library", "Requested": on a poster, a result's row and a season;
    /// nothing while it can be added or requested.
    var badge: (text: String, color: Color)? {
        switch self {
        case .available: ("In library", Palette.ok)
        case .partial: ("Partly in library", Palette.ok)
        case .requested: ("Requested", Palette.requests)
        case .requestable: nil
        }
    }
}

extension SeasonChoice {
    var label: String { "Season \(number)" }

    /// Where it stands, or how many episodes it has while it can be added. Sonarr's own seasons
    /// say what Sonarr knows of them: "Monitored", which isn't yet on disk; Seerr's, "In library".
    func stateLabel(requesting: Bool) -> String {
        if !requesting, state == .available { return "Monitored" }
        return state.badge?.text ?? episodes.map { $0 == 1 ? "1 episode" : "\($0) episodes" } ?? ""
    }
}
