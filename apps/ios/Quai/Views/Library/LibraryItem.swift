import SwiftUI

extension Components.Schemas.LibraryItem: Identifiable {}

extension Components.Schemas.LibraryItem {
    var kindLabel: String { kind == .movie ? String(localized: "Movie") : String(localized: "Series") }

    /// "Movie · 2024"
    var caption: String { [kindLabel, year.map { String($0) }].compactMap(\.self).joined(separator: " · ") }

    /// The grid's caption: a movie without its file that Radarr waits for (wanted, or not out yet)
    /// says its release day, past or to come, "Movie · 17 Nov 2026"; every other title, its year.
    func gridCaption(locale: Locale = .current) -> String {
        guard status == .wanted || status == .notAvailable,
              let day = releaseDay.flatMap({ Format.day($0, locale: locale) }) else { return caption }
        return "\(kindLabel) · \(day)"
    }

    /// The poster of the grid and of the title's detail: one size, so opening a title shows the
    /// image the grid already loaded instead of loading another.
    var posterThumbnail: URL? { PosterSize.grid.url(posterUrl) }

    var serviceName: String { kind.serviceName }
}

extension Components.Schemas.TitleKind {
    /// Where a title of this kind is.
    var serviceName: String { self == .movie ? "Radarr" : "Sonarr" }
    /// Delete's name for it, on its button as on its confirmation.
    var deleteLabel: String { self == .movie ? String(localized: "Delete movie") : String(localized: "Delete series") }
}

/// Which titles show, whatever their kind: all of them, or only those on disk, downloading, missing or not out yet.
enum LibraryFilter: Hashable, CaseIterable {
    case all, onDisk, downloading, wanted, notOutYet

    var label: String {
        switch self {
        case .all: String(localized: "Everything")
        case .onDisk: String(localized: "On disk")
        case .downloading: String(localized: "Downloading")
        case .wanted: String(localized: "Wanted")
        case .notOutYet: String(localized: "Not out yet")
        }
    }

    func includes(_ item: LibraryItem) -> Bool {
        switch self {
        case .all: true
        case .onDisk: item.status == .available
        case .downloading: item.status == .downloading
        case .wanted: item.status == .wanted
        case .notOutYet: item.status == .notAvailable
        }
    }
}
