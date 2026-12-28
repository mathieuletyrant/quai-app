import Foundation

typealias MediaRequest = Components.Schemas.MediaRequest

extension MediaRequest {
    /// "Julie · Series · Seasons 1, 2 · 4K"
    var facts: String {
        var parts = [requester, kind == .movie ? String(localized: "Movie") : String(localized: "Series")]
        if let year { parts.append(String(year)) }
        if !seasons.isEmpty {
            let numbers = seasons.map(String.init).joined(separator: ", ")
            parts.append(seasons.count == 1 ? String(localized: "Season \(numbers)") : String(localized: "Seasons \(numbers)"))
        }
        if is4k { parts.append("4K") }
        return parts.joined(separator: " · ")
    }
}
