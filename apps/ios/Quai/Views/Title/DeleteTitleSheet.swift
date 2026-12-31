import SwiftUI

/// A title to delete (GLOSSARY: delete): the one its page shows, a long press in the Library chose,
/// or a not monitored title's fix names; or one season of a series, from its page.
struct TitleToDelete: Identifiable, Equatable {
    /// Its library id: the title's, or the season's.
    let id: String
    let title: String
    /// "Season 2", for a season.
    var seasonName: String?
    /// A season's series, by its library id.
    var titleId: String?
}

/// Delete's confirmation, under the title's poster: what becomes of it place by place, its torrents,
/// and, always in sight at the foot, the choice to leave them seeding or not, none made in advance. A
/// series can stay in Sonarr for its next seasons, and a title in Seerr with its requests.
struct DeleteTitleSheet: View {
    let target: TitleToDelete
    /// Once deleted: the page it was opened from closes.
    var deleted: () -> Void = {}
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var deletion: TitleDeletion?
    @State private var keeping = false
    /// Kept from one deletion to the next: a home that wants Seerr's history wants it for every title.
    @AppStorage("keepInSeerr") private var keepInSeerr = false
    @State private var asking = Asking()
    /// Why what it would take couldn't be read.
    @State private var failure: String?
    /// What is still there after the deletion: said before the sheet closes.
    @State private var notFollowed: [String]?
    @State private var detent = PresentationDetent.medium

    private var deleting: Bool { asking.isWaiting }
    /// A series kept for its next seasons stays in Seerr anyway.
    private var offersToKeepInSeerr: Bool { deletion?.canStayInSeerr == true && !keeping && connection.keepsDeletedInSeerr }
    private var keepingInSeerr: Bool { offersToKeepInSeerr && keepInSeerr }
    /// The title in the Library, for its poster.
    private var item: LibraryItem? { connection.library?.items.first { $0.id == target.titleId ?? target.id } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                header
                if let notFollowed {
                    MessageTile(
                        title: String(localized: "Deleted, but not everywhere"),
                        message: notFollowed.joined(separator: "\n"),
                        systemImage: "exclamationmark.triangle.fill",
                        color: Palette.toFix
                    )
                } else {
                    if let failure = asking.failure ?? failure {
                        MessageTile.failure(String(localized: "Couldn't delete it"), failure)
                    }
                    if let deletion {
                        details(deletion)
                    } else if failure == nil {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 20)
                    }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.bottom, Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaBar(edge: .bottom) { foot }
        .posterBackdrop(item?.posterThumbnail)
        .sheetBar(deletion?.deleteLabel ?? String(localized: "Delete"), subtitle: "")
        .interactiveDismissDisabled(deleting)
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .task(id: target.id) { await load() }
    }

    private var header: some View {
        HStack(spacing: 14) {
            Poster(url: item?.posterThumbnail, title: target.title)
                .frame(width: 64)
            VStack(alignment: .leading, spacing: 4) {
                Text(target.title)
                    .font(.system(.title2, weight: .bold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if let caption = target.seasonName ?? item?.caption {
                    Text(caption).font(QuaiFont.subheadline).foregroundStyle(Palette.secondaryText)
                }
            }
        }
    }

    @ViewBuilder private func details(_ deletion: TitleDeletion) -> some View {
        GroupedSection {
            ForEach(deletion.fates(keeping: keeping, keepingInSeerr: keepingInSeerr)) { fate in
                ListRow(title: fate.place, systemImage: fate.symbol, iconColor: fate.goes ? Palette.alert : Palette.ok, value: fate.outcome)
            }
        }
        .animation(.smooth(duration: 0.25), value: keeping)
        .animation(.smooth(duration: 0.25), value: keepInSeerr)
        if deletion.nextSeasons {
            GroupedSection(footer: String(localized: "What aired isn't downloaded again; what airs from now on is.")) {
                Toggle(isOn: $keeping) {
                    Text("Keep for next seasons").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                }
                .tint(.quaiAccent)
                .padding(.horizontal, 14)
                .rowHeight(52)
                .accessibilityIdentifier("keep-for-next-seasons")
            }
        }
        if offersToKeepInSeerr {
            GroupedSection {
                Toggle(isOn: $keepInSeerr) {
                    Text("Keep in Seerr").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                }
                .tint(.quaiAccent)
                .padding(.horizontal, 14)
                .rowHeight(52)
                .accessibilityIdentifier("keep-in-seerr")
            }
        }
        if !deletion.torrents.isEmpty {
            GroupedSection(header: String(localized: "\(deletion.torrents.count) torrents seed it")) {
                ForEach(deletion.torrents, id: \.torrent.hash) { DeletionTorrentRow(torrent: $0.torrent) }
            }
        }
        if !deletion.packsStaying.isEmpty {
            GroupedSection(header: String(localized: "\(deletion.packsStaying.count) packs keep seeding")) {
                ForEach(deletion.packsStaying, id: \.torrent.hash) { DeletionTorrentRow(torrent: $0.torrent) }
            }
        }
        ForEach(deletion.torrentsNotes, id: \.self) { note in
            Text(note)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
                .padding(.horizontal, 16)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// The buttons, whatever the number of torrents above.
    private var foot: some View {
        VStack(spacing: 10) {
            if notFollowed != nil {
                Button("Done") { close() }.buttonStyle(PillButtonStyle())
            } else if deleting {
                ProgressView().frame(maxWidth: .infinity, minHeight: 50)
            } else if let deletion {
                if deletion.asksAboutTorrents {
                    DeletionChoice(
                        label: String(localized: "Delete, leave seeding"), note: deletion.leaveSeedingNote,
                        symbol: "arrow.up", back: deletion.leaveSeedingBack
                    ) { delete([]) }
                        .accessibilityIdentifier("delete-leave-seeding")
                    DeletionChoice(
                        label: String(localized: "Delete with its torrents"), note: String(localized: "Their ratio and seed time stop"),
                        symbol: "trash.fill", back: deletion.withTorrentsBack, deletesAll: true
                    ) { delete(deletion.torrents.map(\.torrent.hash)) }
                        .accessibilityIdentifier("delete-with-torrents")
                } else {
                    Button(keeping ? String(localized: "Delete its files") : deletion.deleteLabel, role: .destructive) { delete([]) }
                        .buttonStyle(PillButtonStyle(destructive: true))
                        .accessibilityIdentifier("delete")
                }
            }
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.vertical, 10)
    }

    private func load() async {
        if connection.health == nil { await connection.loadHealth() }
        do {
            let found = try await connection.titleDeletion(target.id)
            deletion = found
            if found.hasMoreToRead || offersToKeepInSeerr { detent = .large }
        } catch where error.isCancellation {
            return
        } catch ConnectionError.server(404) {
            failure = String(localized: "This home's Quai can't delete a title from here yet: update it.")
        } catch {
            failure = error.quaiMessage
        }
    }

    private func delete(_ torrents: [String]) {
        asking.run {
            try await connection.deleteTitle(target.id, torrents: torrents, keepForNextSeasons: keeping, keepInSeerr: keepingInSeerr)
        } then: { outcome in
            if outcome.notFollowed.isEmpty { close() } else { notFollowed = outcome.notFollowed }
        }
    }

    private func close() {
        dismiss()
        deleted()
    }
}

extension View {
    /// Delete's confirmation over this view, for the title set.
    func deleteTitleSheet(_ target: Binding<TitleToDelete?>, deleted: @escaping () -> Void = {}) -> some View {
        sheet(item: target) { title in
            DeleteTitleSheet(target: title, deleted: deleted)
        }
    }
}
