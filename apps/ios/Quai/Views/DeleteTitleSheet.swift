import SwiftUI

typealias TitleDeletion = Components.Schemas.TitleDeletion
typealias TitleDeleted = Components.Schemas.TitleDeleted

/// A title to delete (GLOSSARY: delete): the one its page shows, a long press in the Library chose,
/// or a not monitored title's fix names.
struct TitleToDelete: Identifiable, Equatable {
    /// Its library id.
    let id: String
    let title: String
}

/// What the confirmation says of a deletion, apart from its views.
extension TitleDeletion {
    private var serviceName: String { kind == .movie ? "Radarr" : "Sonarr" }

    var heading: String { kind == .movie ? "Delete movie" : "Delete series" }

    /// What becomes of the title, place by place.
    func fates(keeping: Bool, seerr: Bool) -> [Fate] {
        [
            Fate(place: "Files", symbol: "internaldrive", outcome: sizeBytes > 0 ? "\(Format.bytes(sizeBytes)) deleted" : "None", goes: sizeBytes > 0),
            Fate(place: serviceName, symbol: kind == .movie ? "film" : "tv", outcome: keeping ? "Kept for next seasons" : "Removed", goes: !keeping),
            seerr ? Fate(place: "Seerr", symbol: "person.2", outcome: keeping ? "Kept" : "Removed, with every request", goes: !keeping) : nil,
        ].compactMap(\.self)
    }

    /// One place a title is in, and what its deletion does there.
    struct Fate: Equatable, Identifiable {
        let place: String
        let symbol: String
        let outcome: String
        let goes: Bool
        var id: String { place }
    }

    /// Whether there is a choice to make about its torrents.
    var asksAboutTorrents: Bool { !torrents.isEmpty && torrentsCanGo }

    /// Why there is no choice, or what Quai can't tell.
    var torrentsNotes: [String] {
        var notes: [String] = []
        if !torrents.isEmpty, !torrentsCanGo {
            notes.append("They keep seeding: their download client can't delete a torrent's files.")
        }
        if othersMaySeed {
            notes.append(torrents.isEmpty
                ? "0 torrents: Quai found none seeding its files. One it can't tie to this title would stay."
                : "Quai can't tell whether other torrents seed its files too: any that do stay.")
        }
        return notes
    }

    /// The space surely back when they are left seeding, "0 GB" included; nil when Quai isn't sure.
    var leaveSeedingBack: String? { spaceBack.map { Self.back($0.leaveSeeding) } }

    /// The space surely back when they go too; nil when Quai isn't sure.
    var withTorrentsBack: String? { spaceBack.map { Self.back($0.withTorrents) } }

    private static func back(_ bytes: Double) -> String { bytes > 0 ? Format.bytes(bytes) : "0 GB" }
}

/// Delete's confirmation, under the title's poster: what becomes of it place by place, its torrents,
/// and, always in sight at the foot, the choice to leave them seeding or not, none made in advance. A
/// series can stay in Sonarr for its next seasons.
struct DeleteTitleSheet: View {
    let target: TitleToDelete
    /// Once deleted: the page it was opened from closes.
    var deleted: () -> Void = {}
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var deletion: TitleDeletion?
    @State private var keeping = false
    @State private var deleting = false
    @State private var failure: String?
    /// What is still there after the deletion: said before the sheet closes.
    @State private var notFollowed: [String]?
    @State private var detent = PresentationDetent.medium

    /// The title in the Library, for its poster.
    private var item: LibraryItem? { connection.library?.items.first { $0.id == target.id } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                header
                if let notFollowed {
                    MessageTile(
                        title: "Deleted, but not everywhere",
                        message: notFollowed.joined(separator: "\n"),
                        systemImage: "exclamationmark.triangle.fill",
                        color: Palette.toFix
                    )
                } else {
                    if let failure {
                        MessageTile(title: "Couldn't delete it", message: failure, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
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
        .sheetBar(deletion?.heading ?? "Delete", subtitle: "")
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
                if let caption = item?.caption {
                    Text(caption).font(QuaiFont.subheadline).foregroundStyle(Palette.secondaryText)
                }
            }
        }
    }

    @ViewBuilder private func details(_ deletion: TitleDeletion) -> some View {
        GroupedSection {
            ForEach(deletion.fates(keeping: keeping, seerr: connection.reaches(.seerr))) { fate in
                ListRow(title: fate.place, systemImage: fate.symbol, iconColor: fate.goes ? Palette.alert : Palette.ok, value: fate.outcome)
            }
        }
        .animation(.smooth(duration: 0.25), value: keeping)
        if deletion.nextSeasons {
            GroupedSection(footer: "What aired isn't downloaded again; what airs from now on is.") {
                Toggle(isOn: $keeping) {
                    Text("Keep for next seasons").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                }
                .tint(.quaiAccent)
                .padding(.horizontal, 14)
                .rowHeight(52)
                .accessibilityIdentifier("keep-for-next-seasons")
            }
        }
        if !deletion.torrents.isEmpty {
            GroupedSection(header: deletion.torrents.count == 1 ? "1 torrent seeds it" : "\(deletion.torrents.count) torrents seed it") {
                ForEach(deletion.torrents, id: \.torrent.hash) { DeletionTorrentRow(torrent: $0.torrent) }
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
                        label: "Delete, leave seeding", note: "Its torrents keep their files",
                        symbol: "arrow.up", back: deletion.leaveSeedingBack
                    ) { delete([]) }
                        .accessibilityIdentifier("delete-leave-seeding")
                    DeletionChoice(
                        label: "Delete with its torrents", note: "Their ratio and seed time stop",
                        symbol: "trash.fill", back: deletion.withTorrentsBack
                    ) { delete(deletion.torrents.map(\.torrent.hash)) }
                        .accessibilityIdentifier("delete-with-torrents")
                } else {
                    Button(role: .destructive) { delete([]) } label: {
                        Text(keeping ? "Delete its files" : deletion.heading)
                            .font(.system(.subheadline, weight: .semibold))
                            .frame(maxWidth: .infinity, minHeight: 50)
                            .foregroundStyle(Palette.inkOnDeep)
                            .background(Palette.alert, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("delete")
                }
            }
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.vertical, 10)
    }

    private func load() async {
        do {
            let found = try await connection.titleDeletion(target.id)
            deletion = found
            // Whole, so neither choice is out of sight.
            if !found.torrents.isEmpty { detent = .large }
        } catch where error.isCancellation {
            return
        } catch ConnectionError.server(404) {
            failure = "This home's Quai can't delete a title from here yet: update it."
        } catch {
            failure = error.quaiMessage
        }
    }

    private func delete(_ torrents: [String]) {
        deleting = true
        failure = nil
        Task {
            do {
                let outcome = try await Felt.result(await connection.deleteTitle(target.id, torrents: torrents, keepForNextSeasons: keeping))
                if outcome.notFollowed.isEmpty { close() } else { notFollowed = outcome.notFollowed }
            } catch {
                failure = error.message(replacing: failure)
            }
            deleting = false
        }
    }

    private func close() {
        dismiss()
        deleted()
    }
}

/// A torrent of the title to delete: what it would lose, its ratio and its seed time, on the right.
private struct DeletionTorrentRow: View {
    let torrent: SeedingTorrent

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(torrent.name)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                    // Whole: the season, or the pack, is in the middle of it.
                    .fixedSize(horizontal: false, vertical: true)
                if let tracker = torrent.tracker {
                    Text(tracker).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 2) {
                Text("ratio \(torrent.ratio.formatted(.number.precision(.fractionLength(2))))")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                if let seconds = torrent.seedingSeconds {
                    Text(Format.seedTime(seconds)).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                }
            }
            .monospacedDigit()
            .fixedSize()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .rowHeight(56)
        .accessibilityElement(children: .combine)
    }
}

/// One of the two ways to delete a title that seeds, with the space it gives back when Quai is sure.
private struct DeletionChoice: View {
    let label: String
    let note: String
    let symbol: String
    let back: String?
    let act: () -> Void

    var body: some View {
        Button(role: .destructive, action: act) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Palette.inkOnDeep)
                    .frame(width: 34, height: 34)
                    .background(Palette.alert, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.system(.subheadline, weight: .semibold)).foregroundStyle(Palette.alert)
                    Text(note).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                }
                Spacer(minLength: 0)
                if let back {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(back).font(.system(.subheadline, weight: .semibold)).foregroundStyle(Palette.primaryText)
                        Text("back").font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                    }
                    .monospacedDigit()
                    .fixedSize()
                }
            }
            .padding(.horizontal, 14)
            .rowHeight(64)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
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

extension LibraryItem {
    /// "Delete movie", "Delete series".
    var deleteLabel: String { kind == .movie ? "Delete movie" : "Delete series" }
    /// Not while it downloads: its files would come after.
    var canBeDeleted: Bool { status != .downloading }
}

/// A title's long press in the Library: its page in Radarr or Sonarr, and Delete.
struct LibraryItemMenu: View {
    let item: LibraryItem
    let delete: () -> Void
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let webUrls = item.webUrls, !webUrls.isEmpty {
            Button("Open in \(item.serviceName)", systemImage: "arrow.up.right.square") {
                Task { if let page = await connection.siteToOpen(webUrls) { openURL(page) } }
            }
        }
        if item.canBeDeleted {
            Button(item.deleteLabel, systemImage: "trash", role: .destructive, action: delete)
        }
    }
}
