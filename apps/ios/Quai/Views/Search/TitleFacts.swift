import Foundation

/// What a title says of itself in one line, wherever it shows: the app's lists and Quai's share sheet.
enum Rating {
    /// "★ 7.8", TMDB's average out of 10; nil while nobody voted.
    static func label(_ rating: Double?) -> String? {
        rating.map { "★ " + $0.formatted(.number.precision(.fractionLength(1))) }
    }
}

extension Components.Schemas.SearchResult {
    /// "Movie · 2021"
    var facts: String {
        var parts = [kind == .movie ? String(localized: "Movie") : String(localized: "Series")]
        if let year { parts.append(String(year)) }
        return parts.joined(separator: " · ")
    }

    /// "Movie · 2025 · ★ 7.6": what it is, then its rating if it has one.
    var ratedFacts: String {
        ([facts, Rating.label(rating)] as [String?]).compactMap(\.self).joined(separator: " · ")
    }
}
