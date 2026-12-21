import SwiftUI

typealias TitleDeletion = Components.Schemas.TitleDeletion
typealias TitleDeleted = Components.Schemas.TitleDeleted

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

/// What the confirmation says of a deletion, apart from its views.
extension TitleDeletion {
    /// What will become of the title, place by place: nothing is done yet.
    func fates(keeping: Bool) -> [Fate] {
        if let season {
            // Its series stays, in Seerr too: only the season's monitoring changes.
            return [
                Fate(place: "Library files", symbol: "internaldrive", outcome: "\(Format.bytes(sizeBytes)) will be deleted", goes: true),
                Fate(place: kind.serviceName, symbol: "tv", outcome: "\(SeasonDetail.name(season)) not monitored", goes: false),
            ]
        }
        return [
            Fate(place: "Library files", symbol: "internaldrive", outcome: sizeBytes > 0 ? "\(Format.bytes(sizeBytes)) will be deleted" : "None", goes: sizeBytes > 0),
            Fate(place: kind.serviceName, symbol: kind == .movie ? "film" : "tv", outcome: keeping ? "Stays for next seasons" : "Will be removed", goes: !keeping),
            seerr ? Fate(place: "Seerr", symbol: "person.2", outcome: keeping ? "Stays" : "Will be removed, requests too", goes: !keeping) : nil,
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

    /// "Delete movie", "Delete series", or "Delete season".
    var deleteLabel: String { season == nil ? kind.deleteLabel : "Delete season" }

    /// A season's torrents that hold another season too.
    var packsStaying: [TitleTorrent] { staying ?? [] }

    /// Whether there is a choice to make about its torrents.
    var asksAboutTorrents: Bool { !torrents.isEmpty && torrentsCanGo }

    /// More than where it is: a choice or a note the button would hide at half the screen's height.
    var hasMoreToRead: Bool { !torrents.isEmpty || !packsStaying.isEmpty || nextSeasons || !torrentsNotes.isEmpty }

    /// Why there is no choice, or what Quai can't tell.
    var torrentsNotes: [String] {
        var notes: [String] = []
        if !torrents.isEmpty, !torrentsCanGo {
            notes.append("They keep seeding: their download client can't delete a torrent's files.")
        }
        if othersMaySeed {
            notes.append(torrents.isEmpty
                ? "0 torrents found. Any Quai missed keeps seeding."
                : "Quai can't tell whether other torrents seed its files too: any that do stay.")
        }
        return notes
    }

    /// What becomes of the torrents left seeding. Free up space lists them once no one else has their files:
    /// surely so when they alone hold back the size of every file of the title.
    var leaveSeedingNote: String {
        guard let spaceBack, sizeBytes > 0, spaceBack.withTorrents - spaceBack.leaveSeeding == sizeBytes else {
            return "Its torrents keep their files"
        }
        return "Remove them later in Free up space"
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
    private var item: LibraryItem? { connection.library?.items.first { $0.id == target.titleId ?? target.id } }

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
                        MessageTile.failure("Couldn't delete it", failure)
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
        .sheetBar(deletion?.deleteLabel ?? "Delete", subtitle: "")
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
            ForEach(deletion.fates(keeping: keeping)) { fate in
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
        if !deletion.packsStaying.isEmpty {
            GroupedSection(header: deletion.packsStaying.count == 1 ? "1 pack keeps seeding" : "\(deletion.packsStaying.count) packs keep seeding") {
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
                        label: "Delete, leave seeding", note: deletion.leaveSeedingNote,
                        symbol: "arrow.up", back: deletion.leaveSeedingBack
                    ) { delete([]) }
                        .accessibilityIdentifier("delete-leave-seeding")
                    DeletionChoice(
                        label: "Delete with its torrents", note: "Their ratio and seed time stop",
                        symbol: "trash.fill", back: deletion.withTorrentsBack, deletesAll: true
                    ) { delete(deletion.torrents.map(\.torrent.hash)) }
                        .accessibilityIdentifier("delete-with-torrents")
                } else {
                    Button(keeping ? "Delete its files" : deletion.deleteLabel, role: .destructive) { delete([]) }
                        .buttonStyle(PillButtonStyle(destructive: true))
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
            if found.hasMoreToRead { detent = .large }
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
                Text("ratio \(Format.ratio(torrent.ratio))")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                if let seconds = torrent.seedingSeconds {
                    Text(Format.duration(seconds)).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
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
    /// Red: nothing of the title is left. The other choice leaves its torrents their files.
    var deletesAll = false
    let act: () -> Void

    var body: some View {
        Button(role: .destructive, action: act) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .semibold))
                    .frame(width: 34, height: 34)
                    .background(deletesAll ? Palette.inkOnDeep.opacity(0.2) : Palette.raised, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.system(.subheadline, weight: .semibold))
                    Text(note).font(QuaiFont.caption)
                }
                Spacer(minLength: 0)
                if let back {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(back).font(.system(.subheadline, weight: .semibold))
                        Text("back").font(QuaiFont.caption)
                    }
                    .monospacedDigit()
                    .fixedSize()
                }
            }
            .padding(.horizontal, 14)
            .rowHeight(64)
            .foregroundStyle(deletesAll ? Palette.inkOnDeep : Palette.primaryText)
            .background(deletesAll ? Palette.alert : Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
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
                return trailerFailed("TMDB has no trailer of \(item.title).")
            }
            openURL(trailer)
        } catch {
            trailerFailed(error.quaiMessage)
        }
    }
}
