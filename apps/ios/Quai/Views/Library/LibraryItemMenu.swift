import SwiftUI

extension LibraryItem {
    /// Not while it downloads: its files would come after.
    var canBeDeleted: Bool { status != .downloading }
}

/// A title's long press in the Library: its trailer, its page in Radarr or Sonarr, and Delete.
struct LibraryItemMenu: View {
    let item: LibraryItem
    /// Why its trailer didn't open.
    let trailerFailed: (String) -> Void
    let delete: () -> Void
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let tmdbId = connection.titleInfoId(of: item) {
            line(.trailer { Task { await watchTrailer(tmdbId) } })
        }
        if let webUrls = item.webUrls, !webUrls.isEmpty {
            line(.service(item.serviceName) {
                Task { if let page = await connection.siteToOpen(webUrls) { openURL(page) } }
            })
        }
        if item.canBeDeleted {
            Button(item.kind.deleteLabel, systemImage: "trash", role: .destructive, action: delete)
        }
    }

    private func line(_ shortcut: TitleShortcut) -> some View {
        Button(shortcut.label, systemImage: shortcut.systemImage, action: shortcut.open)
    }

    /// Read on the tap: the Library doesn't know which titles have one.
    private func watchTrailer(_ tmdbId: Int) async {
        do {
            guard let trailer = try await connection.titleInfo(item.kind, tmdbId: tmdbId).trailer else {
                return trailerFailed(String(localized: "TMDB has no trailer of \(item.title)."))
            }
            openURL(trailer)
        } catch {
            trailerFailed(error.quaiMessage)
        }
    }
}
