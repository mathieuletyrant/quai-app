import Foundation

/// A title of the library whose file arrived lately (GLOSSARY: Downloaded, the tile): what came, and when.
struct DownloadedItem: Identifiable, Equatable {
    let item: LibraryItem
    /// Epoch seconds its last file arrived.
    let arrivedAt: Double
    /// "S2 E5" for an episode that came alone, "8 episodes" for those that came together; nil for a movie.
    let episodes: String?

    var id: LibraryItem.ID { item.id }

    /// The titles Quai Home says arrived, in its order, with their rows in the library: not one deleted
    /// since, nor one whose files were.
    static func of(_ downloaded: [Components.Schemas.DownloadedTitle], in library: [LibraryItem]) -> [DownloadedItem] {
        guard !downloaded.isEmpty else { return [] }
        let wanted = Set(downloaded.map(\.id))
        let rows = Dictionary(
            library.lazy.filter { $0.sizeBytes > 0 && wanted.contains($0.id) }.map { ($0.id, $0) },
            uniquingKeysWith: { first, _ in first }
        )
        return downloaded.compactMap { title in
            rows[title.id].map { DownloadedItem(item: $0, arrivedAt: title.at, episodes: title.episodes.map(label)) }
        }
    }

    private static func label(_ episodes: Components.Schemas.DownloadedEpisodes) -> String {
        if let only = episodes.only { return "S\(only.season) E\(only.episode)" }
        return episodes.count == 1 ? "1 episode" : "\(episodes.count) episodes"
    }

    /// "2h ago", "yesterday"
    func ago(now: Date = .now, locale: Locale = .current) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.dateTimeStyle = .named
        formatter.unitsStyle = .abbreviated
        // A clock ahead of the iPhone's: just now, never "in 2 min".
        return formatter.localizedString(for: min(Date(timeIntervalSince1970: arrivedAt), now), relativeTo: now)
    }

    /// "S2 E5 · 2h ago"; a movie's, "2h ago".
    func arrival(now: Date = .now, locale: Locale = .current) -> String {
        [episodes, ago(now: now, locale: locale)].compactMap(\.self).joined(separator: " · ")
    }
}
