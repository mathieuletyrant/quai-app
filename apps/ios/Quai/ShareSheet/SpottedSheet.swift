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

    /// What a spotted title's row ends with.
    enum Offer: Equatable {
        case inLibrary
        /// Its Add (or Request) button opens this Title link: Quai adds it, as from Search.
        case add(URL)
        /// Not in library, and no link names it.
        case nothing
    }

    /// In library or not, and nothing else (GLOSSARY: Spotted).
    static func offer(for title: Components.Schemas.SearchResult) -> Offer {
        if title.state == .available { return .inLibrary }
        return TitleLink.url(for: title).map(Offer.add) ?? .nothing
    }
}
