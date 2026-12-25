import Foundation

/// What Quai's share sheet shows of a link sent to Spotarr (GLOSSARY: Share sheet, Identification).
enum SpottedSheet: Equatable {
    case identifying
    /// The spotted titles, the most likely first.
    case titles([Components.Schemas.SearchResult])
    case nothingSpotted
    /// A home without Spotarr.
    case noSpotarr
    /// The link didn't reach Spotarr, or Spotarr didn't answer: why.
    case failed(String)

    /// Where a Share stands: Identifying while Spotarr works on it, then its titles or Nothing spotted.
    init(_ share: Components.Schemas.Share) {
        if share.identification.isIdentifying {
            self = .identifying
        } else if share.identification == .ready, !share.candidates.isEmpty {
            self = .titles(share.candidates.map(\.title))
        } else {
            self = .nothingSpotted
        }
    }

    /// Why the link wasn't taken: Quai Home has no Spotarr (it answers not found), or anything else, in its words.
    init(failure error: any Error) {
        self = error.isUnknownRoute ? .noSpotarr : .failed(error.quaiMessage)
    }

    /// How many reads in a row may fail before the sheet stops following a Share.
    static let missedReads = 5

    /// What a failed read of a followed Share shows; nil keeps the sheet as it is, and the next read tries again.
    /// A Share that is gone (deleted in Spotarr) has nothing spotted; after `missedReads` in a row, why.
    init?(missed: Int, error: any Error) {
        if error.isUnknownRoute {
            self = .nothingSpotted
        } else if missed >= Self.missedReads {
            self = .failed(error.quaiMessage)
        } else {
            return nil
        }
    }

    /// What it says in one line; nil when its titles say it.
    var line: String? {
        switch self {
        case .identifying: "Identifying"
        case .titles: nil
        case .nothingSpotted: "Nothing spotted"
        case .noSpotarr: "This home has no Spotarr."
        case let .failed(why): why
        }
    }

    /// The link as its card shows it: "instagram.com/reel/abc", without its scheme, "www." or a closing slash.
    static func shown(_ link: URL) -> String {
        var text = link.absoluteString
        for start in ["https://", "http://", "www."] where text.hasPrefix(start) {
            text.removeFirst(start.count)
        }
        return text.hasSuffix("/") ? String(text.dropLast()) : text
    }

    /// Under a spotted title's name: "Movie · 2025 · ★ 7.6".
    static func facts(of title: Components.Schemas.SearchResult) -> String {
        var parts = [title.kind == .movie ? "Movie" : "Series"]
        if let year = title.year { parts.append(String(year)) }
        if let rating = title.rating { parts.append("★ " + String(format: "%.1f", rating)) }
        return parts.joined(separator: " · ")
    }

    /// What a spotted title's row ends with.
    enum Offer: Equatable {
        case inLibrary
        /// Its Add (or Request) button opens this link in Quai, which adds it: its Title link, else its Share's page.
        case add(URL)
        /// Not in library, and no link names it.
        case nothing
    }

    /// In library or not, and nothing else (GLOSSARY: Spotted). A title no Title link names (a series, which Spotarr
    /// knows by its TMDB id alone) opens its Share's page instead, where it is added.
    static func offer(for title: Components.Schemas.SearchResult, sharePage: URL?) -> Offer {
        if title.state == .available { return .inLibrary }
        return (TitleLink.url(for: title) ?? sharePage).map(Offer.add) ?? .nothing
    }
}
