import SwiftUI

typealias SeedingOnlyTitle = Components.Schemas.SeedingOnlyTitle
typealias SeedingTorrent = Components.Schemas.SeedingTorrent

extension Components.Schemas.SeedingTorrent: Identifiable {
    var id: String { hash }

    /// "tracker.c411.org · ratio 0.53": where it seeds, and how far.
    func detail(locale: Locale = .current) -> String {
        let shown = "ratio " + ratio.formatted(.number.precision(.fractionLength(2)).locale(locale))
        return [tracker, shown].compactMap(\.self).joined(separator: " · ")
    }
}

extension Components.Schemas.SeedingOnlyTitle: Identifiable {
    /// Why Quai is sure, when it isn't simply out of the library.
    var whyText: String? {
        switch why {
        case .unlinked: "Cleanuparr found it unlinked"
        case .noFile: "in the library without a file"
        case .notInLibrary: nil
        }
    }

    /// A series' title names its season or episode after a "·" ("Andor · Season 1"): a TV; a film otherwise.
    var symbol: String { title.contains(" · ") ? "tv" : "film" }

    /// One torrent: where it seeds, its ratio, and why. Several: how many, and why (each torrent then
    /// unfolds in `SeedingTorrents`).
    func detail(locale: Locale = .current) -> String {
        let first = torrents.count == 1 ? torrents[0].detail(locale: locale) : "\(torrents.count) torrents"
        return [first, whyText].compactMap(\.self).joined(separator: " · ")
    }
}

extension [SeedingOnlyTitle] {
    /// The names of every torrent that goes with these titles, one a line; past `limit`, how many more.
    func goingNames(limit: Int = 8) -> String {
        let names = flatMap { $0.torrents.map(\.name) }
        let shown = names.prefix(limit).joined(separator: "\n")
        return names.count > limit ? shown + "\nand \(names.count - limit) more" : shown
    }
}

extension Components.Schemas.SeedingOnly {
    /// "132 GB only seed, for 5 titles you no longer have"
    var summary: String {
        "\(Format.bytes(sizeBytes)) only seed, for \(items.count) title\(items.count == 1 ? "" : "s") you no longer have"
    }

    /// What may be missing, and why; none when everything answered.
    var note: String? {
        let needed = unavailable.filter { $0 != .cleanuparr }
        if !needed.isEmpty {
            let names = needed.map { ServiceLook.name($0.rawValue) }.joined(separator: " and ")
            return "\(names) didn't answer: nothing is listed, Quai can't be sure what the library holds. Pull to try again."
        }
        return unavailable.isEmpty ? nil : "Cleanuparr didn't answer: what it found unlinked may be missing."
    }

    /// "Checked 4 minutes ago": when Quai Home worked the list out; none from a Quai Home before it.
    func checkedText(now: Date = .now, locale: Locale = .current) -> String? {
        guard let checkedAt else { return nil }
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.dateTimeStyle = .named
        let checked = Date(timeIntervalSince1970: checkedAt / 1000)
        // A clock a little ahead of the iPhone's: never "in 3 seconds".
        return "Checked " + formatter.localizedString(for: min(checked, now), relativeTo: now)
    }

    /// This list with the posters `shown` has for the same titles: read without them (Storage's
    /// row), it doesn't take away what the sheet shows.
    func keepingPosters(of shown: Self?) -> Self {
        guard let shown else { return self }
        let posters = Dictionary(shown.items.compactMap { item in item.posterUrl.map { (item.id, $0) } }) { first, _ in first }
        var kept = self
        kept.items = items.map { item in
            var item = item
            item.posterUrl = item.posterUrl ?? posters[item.id]
            return item
        }
        return kept
    }
}

/// Storage's way into Free up space: how much only seeds. There while anything does.
struct FreeUpSpaceRow: View {
    let list: Components.Schemas.SeedingOnly
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                SymbolSquare(systemImage: "arrow.up.circle", color: Palette.storage, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Free up space")
                        .font(QuaiFont.bodyEmphasized)
                        .foregroundStyle(Palette.primaryText)
                    Text(list.summary)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

/// Free up space (GLOSSARY): the titles no longer in Radarr or Sonarr whose torrents only seed,
/// largest first. Tick some, then Remove: their torrents leave qBittorrent with their files, and
/// the space comes back. Opened from Storage and from a Disk low alert.
struct FreeUpSpaceSheet: View {
    @Environment(Connection.self) private var connection
    @State private var picked: Set<String> = []
    @State private var confirming = false
    @State private var removing = false
    @State private var failure: String?
    @State private var freed: Components.Schemas.SpaceFreed?

    private var list: Components.Schemas.SeedingOnly? { connection.seedingOnly }
    private var items: [SeedingOnlyTitle] { list?.items ?? [] }
    private var chosen: [SeedingOnlyTitle] { items.filter { picked.contains($0.id) } }
    private var chosenBytes: Double { chosen.reduce(0) { $0 + $1.sizeBytes } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                SheetHeader(title: "Free up space", subtitle: "Titles no longer in Radarr or Sonarr: their torrents only seed.")
                if let failure {
                    MessageTile(title: "Couldn't remove them", message: failure, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                }
                if let freed {
                    MessageTile(
                        title: "\(Format.bytes(freed.sizeBytes)) back",
                        message: "\(freed.torrents) torrent\(freed.torrents == 1 ? "" : "s") removed from qBittorrent, with their files.",
                        systemImage: "checkmark.seal.fill",
                        color: Palette.ok
                    )
                }
                if let error = connection.seedingOnlyError {
                    MessageTile(title: "Can't read the torrents", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                }
                if let list, list.checkedAt != nil {
                    // Every minute: a sheet left open doesn't say "now" for a quarter of an hour.
                    TimelineView(.everyMinute) { context in
                        Text("\(list.checkedText(now: context.date) ?? "") · pull to check again")
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.tertiaryText)
                            .padding(.horizontal, 4)
                    }
                }
                if let note = list?.note {
                    Text(note)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .padding(.horizontal, 4)
                }
                if let list {
                    if list.items.isEmpty, list.note == nil {
                        MessageTile(
                            title: "Nothing only seeds",
                            message: "Every torrent holds a title of the library.",
                            systemImage: "checkmark.seal.fill",
                            color: Palette.ok
                        )
                    } else if !list.items.isEmpty {
                        GroupedSection(footer: "Their trackers' ratio and bonus points stop growing once they go.") {
                            ForEach(items) { item in
                                SeedingOnlyRow(item: item, picked: picked.contains(item.id)) { toggle(item) }
                                    .disabled(removing)
                            }
                        }
                    }
                } else if connection.seedingOnlyError == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .safeAreaInset(edge: .bottom) {
            if !items.isEmpty {
                removeButton
                    .padding(.horizontal, Metrics.gutter)
                    .padding(.vertical, 8)
            }
        }
        .refreshable { await connection.loadSeedingOnly(now: true) }
        .task { await connection.loadSeedingOnly() }
    }

    private var removeLabel: String {
        chosen.isEmpty ? "Select what to remove" : "Remove \(chosen.count) · \(Format.bytes(chosenBytes)) back"
    }

    /// Confirmed in a dialog hung on the button: on iOS 26 it is a popover pointing at it.
    private var removeButton: some View {
        Button { confirming = true } label: {
            HStack(spacing: 6) {
                if removing { ProgressView().controlSize(.small) }
                Text(removeLabel)
            }
        }
        .buttonStyle(FixButtonStyle(prominent: !chosen.isEmpty))
        .disabled(chosen.isEmpty || removing)
        .confirmationDialog(
            "Remove \(chosen.count == 1 ? "this title's torrents" : "these \(chosen.count) titles' torrents")?",
            isPresented: $confirming,
            titleVisibility: .visible
        ) {
            Button("Remove", role: .destructive) { remove() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("They leave qBittorrent with their files: \(Format.bytes(chosenBytes)) back.\n\n\(chosen.goingNames())")
        }
    }

    private func toggle(_ item: SeedingOnlyTitle) {
        if picked.contains(item.id) { picked.remove(item.id) } else { picked.insert(item.id) }
    }

    private func remove() {
        let ids = chosen.map(\.id)
        removing = true
        Task {
            do {
                freed = try await connection.removeSeedingOnly(ids)
                picked = []
                failure = nil
            } catch {
                failure = error.message(replacing: failure)
            }
            removing = false
        }
    }
}

/// A title Free up space can remove: its tick picks it. One with several torrents (cross-seeds) unfolds
/// on a tap, as an activity does, to show each torrent; one with a single torrent is picked by a tap anywhere.
struct SeedingOnlyRow: View {
    let item: SeedingOnlyTitle
    let picked: Bool
    let pick: () -> Void
    @State private var unfolded: Bool

    /// `unfolded`: its torrents shown at first (the screenshots); folded otherwise.
    init(item: SeedingOnlyTitle, picked: Bool, unfolded: Bool = false, pick: @escaping () -> Void) {
        self.item = item
        self.picked = picked
        self.pick = pick
        _unfolded = State(initialValue: unfolded)
    }

    private var unfolds: Bool { item.torrents.count > 1 }

    /// The box of its torrents starts under its poster: past the tick and the gap.
    private let indent: CGFloat = 34

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                Button(action: pick) {
                    Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 22))
                        .foregroundStyle(picked ? Palette.accent : Palette.tertiaryText)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.title)
                .accessibilityAddTraits(picked ? [.isSelected] : [])
                if unfolds {
                    Button {
                        withAnimation(.snappy) { unfolded.toggle() }
                    } label: {
                        summary
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(unfolded ? "Hides its torrents" : "Shows its torrents")
                } else {
                    Button(action: pick) { summary }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(picked ? [.isSelected] : [])
                }
            }
            if unfolded {
                SeedingTorrents(torrents: item.torrents)
                    .padding(.leading, indent)
                    .transition(.opacity)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    /// Its poster, then its name and size over how many torrents hold it or where it seeds.
    private var summary: some View {
        HStack(spacing: 12) {
            SeedingPoster(item: item)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.title)
                        .font(QuaiFont.bodyEmphasized)
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    Text(Format.bytes(item.sizeBytes))
                        .font(QuaiFont.subheadline.monospacedDigit())
                        .fontWeight(.semibold)
                        .foregroundStyle(Palette.storage)
                    if unfolds {
                        Image(systemName: "chevron.down")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Palette.tertiaryText)
                            .rotationEffect(.degrees(unfolded ? 180 : 0))
                            .accessibilityHidden(true)
                    }
                }
                Text(item.detail())
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A seeding-only title's poster, as Radarr or Sonarr found it by name; a film or a TV on its square
/// without one.
struct SeedingPoster: View {
    let item: SeedingOnlyTitle
    var width: CGFloat = 40

    var body: some View {
        PosterThumbnail(url: PosterSize.small.url(item.posterUrl), width: width, cornerRadius: width * 0.2) {
            SymbolSquare(systemImage: item.symbol, color: Palette.storage, size: width)
        }
        .frame(width: width, height: width * 1.5)
    }
}

/// A title's torrents unfolded, in an activity's details box: each one's name, whole, over where it
/// seeds and its ratio.
struct SeedingTorrents: View {
    let torrents: [SeedingTorrent]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(torrents.enumerated()), id: \.element.id) { index, torrent in
                if index > 0 { Rectangle().fill(Palette.separator).frame(height: 1) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(torrent.name)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                    Text(torrent.detail())
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                }
            }
        }
        .detailsBox()
    }
}
