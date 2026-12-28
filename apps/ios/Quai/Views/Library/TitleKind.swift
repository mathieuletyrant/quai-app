import Foundation

extension Components.Schemas.TitleKind {
    /// Where a title of this kind is.
    var serviceName: String { self == .movie ? "Radarr" : "Sonarr" }
    /// Delete's name for it, on its button as on its confirmation.
    var deleteLabel: String { self == .movie ? String(localized: "Delete movie") : String(localized: "Delete series") }
    var symbol: String { self == .movie ? "film" : "tv" }
}
