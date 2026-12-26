import SwiftUI

typealias SeedingOnlyTitle = Components.Schemas.SeedingOnlyTitle

typealias SeedingTorrent = Components.Schemas.SeedingTorrent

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
                    .font(.system(.footnote, weight: .semibold))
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
/// largest first. Tick some, then Remove: their torrents leave the download client with their files, and
/// the space comes back. Opened from Storage and from a Disk low alert.
struct FreeUpSpaceSheet: View {
    @Environment(Connection.self) private var connection
    @State private var picked: Set<String> = []
    @State private var confirming = false
    @State private var refreshing = false
    @State private var asking = Asking()
    @State private var freed: Components.Schemas.SpaceFreed?

    private var removing: Bool { asking.isWaiting }
    private var list: Components.Schemas.SeedingOnly? { connection.seedingOnly }
    private var items: [SeedingOnlyTitle] { list?.items ?? [] }
    private var chosen: [SeedingOnlyTitle] { items.filter { picked.contains($0.id) } }
    private var chosenBytes: Double { chosen.reduce(0) { $0 + $1.sizeBytes } }

    var body: some View {
        // Every minute: a sheet left open doesn't say "now" for a quarter of an hour.
        TimelineView(.everyMinute) { context in
            page.sheetBar(String(localized: "Free up space"), subtitle: list?.checkedText(now: context.date) ?? String(localized: "Titles no longer in Radarr or Sonarr"))
        }
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let failure = asking.failure {
                    MessageTile.failure(String(localized: "Couldn't remove them"), failure)
                }
                if let freed {
                    MessageTile(
                        title: String(localized: "\(Format.bytes(freed.sizeBytes)) back"),
                        message: String(localized: "\(Int(freed.torrents)) torrents removed from \(connection.downloadClientName), with their files."),
                        systemImage: "checkmark.seal.fill",
                        color: Palette.ok
                    )
                }
                if let error = connection.failure(of: \.seedingOnly) {
                    MessageTile.failure(String(localized: "Can't read the torrents"), error)
                }
                if let list, !list.items.isEmpty {
                    FreeUpSpaceSummary(list: list)
                }
                if let note = list?.note {
                    ScreenNote(note)
                }
                if let list {
                    if list.items.isEmpty, list.note == nil {
                        MessageTile(
                            title: String(localized: "Nothing only seeds"),
                            message: String(localized: "Every torrent holds a title of the library."),
                            systemImage: "checkmark.seal.fill",
                            color: Palette.ok
                        )
                    } else if !list.items.isEmpty {
                        GroupedSection {
                            ForEach(items) { item in
                                SeedingOnlyRow(item: item, picked: picked.contains(item.id)) { toggle(item) }
                                    .disabled(removing)
                            }
                        }
                    }
                } else if connection.failure(of: \.seedingOnly) == nil {
                    ScreenLoading()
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
        // No pull to refresh: in a sheet it takes the swipe down that closes it. A fresh read on
        // opening, and the bar's button for another.
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { refreshButton }
        }
        .task { await refresh() }
    }

    /// Asks Quai Home to read the torrents again, not to answer from its last check.
    private var refreshButton: some View {
        Button {
            Task { await refresh() }
        } label: {
            if refreshing { ProgressView() } else { Image(systemName: "arrow.clockwise") }
        }
        .disabled(refreshing || removing)
        .accessibilityLabel("Refresh")
    }

    private func refresh() async {
        refreshing = true
        await connection.loadSeedingOnly(now: true)
        refreshing = false
    }

    private var removeLabel: String {
        chosen.isEmpty ? String(localized: "Select what to remove") : String(localized: "Remove \(chosen.count) · \(Format.bytes(chosenBytes)) back")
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
            chosen.count == 1 ? String(localized: "Remove this title's torrents?") : String(localized: "Remove these \(chosen.count) titles' torrents?"),
            isPresented: $confirming,
            titleVisibility: .visible
        ) {
            Button("Remove", role: .destructive) { remove() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("They leave \(connection.downloadClientName) with their files: \(Format.bytes(chosenBytes)) back. Their trackers' ratio and bonus points stop growing.\n\n\(chosen.goingNames())")
        }
    }

    private func toggle(_ item: SeedingOnlyTitle) {
        if picked.contains(item.id) { picked.remove(item.id) } else { picked.insert(item.id) }
    }

    private func remove() {
        let ids = chosen.map(\.id)
        asking.run { try await connection.removeSeedingOnly(ids) } then: {
            freed = $0
            picked = []
        }
    }
}

/// A title Free up space can remove: its tick picks it. A tap on the rest unfolds it, as an activity
/// does, to show each torrent (one, or with its cross-seeds): where it seeds, its ratio and seed time.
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
                Button {
                    withAnimation(.snappy) { unfolded.toggle() }
                } label: {
                    summary
                }
                .buttonStyle(.plain)
                .accessibilityHint(unfolded ? "Hides its torrents" : "Shows its torrents")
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

    /// Its poster, then its name and size over how many torrents hold it.
    private var summary: some View {
        HStack(spacing: 12) {
            SeedingPoster(item: item)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.title)
                        .font(QuaiFont.bodyEmphasized)
                        .foregroundStyle(Palette.primaryText)
                        .oneLineUnlessLarge()
                    Spacer(minLength: 8)
                    Text(Format.bytes(item.sizeBytes))
                        .font(QuaiFont.subheadline.monospacedDigit())
                        .fontWeight(.semibold)
                        .foregroundStyle(Palette.storage)
                    Image(systemName: "chevron.down")
                        .font(.system(.caption2, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                        .rotationEffect(.degrees(unfolded ? 180 : 0))
                        .accessibilityHidden(true)
                }
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.detail())
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .lineLimit(2)
                    if let seedTime = item.seedTime {
                        Spacer(minLength: 8)
                        SeedTimeLabel(seconds: seedTime)
                            // Under the size: past the chevron's width and gap.
                            .padding(.trailing, 19)
                    }
                }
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

/// A title's seed time under its size, short: "41 d", with a clock.
struct SeedTimeLabel: View {
    let seconds: Double

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: "clock")
                .font(.system(.caption2, weight: .semibold))
            Text(Format.duration(seconds, short: true))
                .monospacedDigit()
        }
        .font(QuaiFont.caption)
        .foregroundStyle(Palette.tertiaryText)
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("seeded \(Format.duration(seconds))")
    }
}

/// Free up space's top, on Storage's tint: what comes back, in large, what the list is, and what its
/// clock and a removal mean.
struct FreeUpSpaceSummary: View {
    let list: Components.Schemas.SeedingOnly

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Format.bytes(list.sizeBytes))
                        .scaledFont(24, weight: .bold, relativeTo: .title2)
                        .monospacedDigit()
                        .tracking(-0.3)
                        .foregroundStyle(Palette.storage)
                    Text("to win back · \(list.titlesText)")
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.primaryText)
                }
                Text("Gone from Radarr and Sonarr, kept only to seed.")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
            }
            VStack(alignment: .leading, spacing: 6) {
                hint("clock", String(localized: "Seed time: each title's least-seeded torrent."))
                hint("chart.line.uptrend.xyaxis", String(localized: "Removed, their ratio and bonus points stop."))
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.storage.opacity(0.12), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Palette.storage.opacity(0.2), lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    private func hint(_ systemImage: String, _ text: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: systemImage)
                .font(.system(.caption, weight: .semibold))
                .foregroundStyle(Palette.storage)
                .frame(width: 16)
            Text(text)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.primaryText.opacity(0.8))
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A title's torrents unfolded, in an activity's details box: each one's name, whole, over where it
/// seeds, its ratio and its seed time.
struct SeedingTorrents: View {
    let torrents: [SeedingTorrent]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(torrents.enumerated()), id: \.element.id) { index, torrent in
                if index > 0 { Rectangle().fill(Palette.separator).frame(height: 1) }
                SeedingTorrentLines(torrent: torrent)
            }
        }
        .detailsBox()
    }
}

/// One torrent: its name, then where it seeds, its ratio and its seed time.
struct SeedingTorrentLines: View {
    let torrent: SeedingTorrent
    /// A line more under it.
    var note: String?
    /// Its name and its detail on one line each, cut when too long: a row that opens them whole in Transfers.
    var oneLine = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Group {
                if oneLine {
                    Text(torrent.name)
                } else {
                    Text(torrent.name)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
            .font(QuaiFont.caption)
            .foregroundStyle(Palette.primaryText)
            Text(torrent.detail())
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.tertiaryText)
            if let note {
                Text(note)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
            }
        }
        .lineLimit(oneLine ? 1 : nil)
    }
}
