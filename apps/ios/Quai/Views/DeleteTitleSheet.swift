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

    /// What goes, and from where.
    func summary(keeping: Bool, seerr: Bool) -> String {
        let files = sizeBytes > 0 ? "its files (\(Format.bytes(sizeBytes)))" : nil
        if keeping {
            let going = files.map { "Sonarr deletes \($0)." } ?? "It has no file to delete."
            return "\(going) The series stays there: what aired isn't downloaded again, what airs from now on is."
        }
        let left = "It leaves \(serviceName)" + (files.map { " with \($0)" } ?? "")
        return seerr ? "\(left), and Seerr with everyone's requests for it." : "\(left)."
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

    /// Under "leave seeding": the space it surely gives back.
    var leaveSeedingNote: String? {
        spaceBack.map { $0.leaveSeeding > 0 ? "\(Format.bytes($0.leaveSeeding)) back" : "No space back while they seed" }
    }

    /// Under "with its torrents": the space surely back, and what stops.
    var withTorrentsNote: String {
        let stops = "their ratio and seed time stop there"
        guard let spaceBack else { return stops.prefix(1).uppercased() + stops.dropFirst() }
        let back = spaceBack.withTorrents > 0 ? "\(Format.bytes(spaceBack.withTorrents)) back" : "No space back, a copy stays elsewhere"
        return "\(back) · \(stops)"
    }
}

/// Delete's confirmation: what goes, its torrents, and the choice to leave them seeding or not, none
/// made in advance; a series can stay in Sonarr for its next seasons.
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

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let notFollowed {
                    MessageTile(
                        title: "Deleted, but not everywhere",
                        message: notFollowed.joined(separator: "\n"),
                        systemImage: "exclamationmark.triangle.fill",
                        color: Palette.toFix
                    )
                    Button("Done") { close() }.buttonStyle(PillButtonStyle())
                } else {
                    if let failure {
                        MessageTile(title: "Couldn't delete it", message: failure, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                    }
                    if let deletion {
                        confirmation(deletion)
                    } else if failure == nil {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                    }
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .sheetBar(deletion?.heading ?? "Delete", subtitle: target.title)
        .interactiveDismissDisabled(deleting)
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .task(id: target.id) { await load() }
    }

    @ViewBuilder private func confirmation(_ deletion: TitleDeletion) -> some View {
        Text(deletion.summary(keeping: keeping, seerr: connection.reaches(.seerr)))
            .font(QuaiFont.subheadline)
            .foregroundStyle(Palette.primaryText)
            .fixedSize(horizontal: false, vertical: true)
        if deletion.nextSeasons {
            GroupedSection {
                Toggle(isOn: $keeping) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Keep for next seasons").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                        Text("It stays in Sonarr, without its files").font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                    }
                }
                .tint(.quaiAccent)
                .padding(.horizontal, 14)
                .rowHeight(56)
                .accessibilityIdentifier("keep-for-next-seasons")
            }
        }
        if !deletion.torrents.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(deletion.torrents.count == 1 ? "1 torrent seeds its files" : "\(deletion.torrents.count) torrents seed its files")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                SeedingTorrents(torrents: deletion.torrents.map(\.torrent))
            }
        }
        ForEach(deletion.torrentsNotes, id: \.self) { note in
            Text(note)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
        if deleting {
            ProgressView().frame(maxWidth: .infinity, minHeight: 50)
        } else if deletion.asksAboutTorrents {
            choice("Delete, leave seeding", note: deletion.leaveSeedingNote, id: "delete-leave-seeding") { delete([]) }
            choice("Delete with its torrents", note: deletion.withTorrentsNote, id: "delete-with-torrents") {
                delete(deletion.torrents.map(\.torrent.hash))
            }
        } else {
            choice("Delete", note: nil, id: "delete") { delete([]) }
        }
    }

    private func choice(_ label: String, note: String?, id: String, act: @escaping () -> Void) -> some View {
        Button(role: .destructive, action: act) {
            VStack(spacing: 2) {
                Text(label).font(.system(.subheadline, weight: .semibold)).foregroundStyle(Palette.alert)
                if let note {
                    Text(note).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText).multilineTextAlignment(.center)
                }
            }
            .padding(.vertical, 10)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Palette.raised, in: RoundedRectangle(cornerRadius: 25, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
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
