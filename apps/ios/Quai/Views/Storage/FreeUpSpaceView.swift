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
/// largest first. Tick some, or all at once, then Remove: their torrents leave the download client with their files, and
/// the space comes back. Opened from Storage and from a Disk low alert.
struct FreeUpSpaceSheet: View {
    @Environment(Connection.self) private var connection
    @State private var picked: Set<String>
    @State private var confirming = false
    @State private var refreshing = false
    @State private var asking = Asking()
    @State private var freed: Components.Schemas.SpaceFreed?

    /// `picked`: the titles ticked at first (the screenshots); none otherwise.
    init(picked: Set<String> = []) {
        _picked = State(initialValue: picked)
    }

    private var removing: Bool { asking.isWaiting }
    private var list: Components.Schemas.SeedingOnly? { connection.seedingOnly }
    private var items: [SeedingOnlyTitle] { list?.items ?? [] }
    private var chosen: [SeedingOnlyTitle] { items.filter { picked.contains($0.id) } }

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
                    FreeUpSpaceSummary(list: list, chosenBytes: chosen.sizeBytes)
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
                        titles
                    }
                } else if connection.failure(of: \.seedingOnly) == nil {
                    ScreenLoading()
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .posterBackdrop(PosterSize.small.url(items.posterUrls.first))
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

    /// The titles, only those on screen made, under Select all: it stays in reach down the list.
    private var titles: some View {
        LazyVStack(spacing: 8, pinnedViews: .sectionHeaders) {
            Section {
                ForEach(items) { item in
                    SeedingOnlyRow(item: item, picked: picked.contains(item.id)) { toggle(item) }
                        .disabled(removing)
                }
            } header: {
                SelectAllBar(picked: chosen.count, of: items.count) {
                    withAnimation(.snappy) { picked = items.allPickedOrNone(after: picked) }
                }
                .disabled(removing)
            }
        }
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

    /// Confirmed in a dialog hung on the button: on iOS 26 it is a popover pointing at it.
    private var removeButton: some View {
        Button { confirming = true } label: {
            HStack(spacing: 6) {
                if removing { ProgressView().controlSize(.small) }
                if chosen.isEmpty {
                    Text("Select what to remove")
                } else {
                    Text("Remove \(chosen.count) titles")
                    Spacer(minLength: 8)
                    Text(Format.bytes(chosen.sizeBytes)).monospacedDigit()
                }
            }
        }
        .buttonStyle(FixButtonStyle(prominent: !chosen.isEmpty, destructive: true))
        .disabled(chosen.isEmpty || removing)
        .confirmationDialog(
            chosen.count == 1 ? String(localized: "Remove this title's torrents?") : String(localized: "Remove these \(chosen.count) titles' torrents?"),
            isPresented: $confirming,
            titleVisibility: .visible
        ) {
            Button("Remove", role: .destructive) { remove() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("They leave \(connection.downloadClientName) with their files: \(Format.bytes(chosen.sizeBytes)) back. Their trackers' ratio and bonus points stop growing.\n\n\(chosen.goingNames())")
        }
    }

    private func toggle(_ item: SeedingOnlyTitle) {
        withAnimation(.snappy) {
            if picked.contains(item.id) { picked.remove(item.id) } else { picked.insert(item.id) }
        }
    }

    private func remove() {
        let ids = chosen.map(\.id)
        asking.run { try await connection.removeSeedingOnly(ids) } then: {
            freed = $0
            picked = []
        }
    }
}

/// Over the titles: how many are ticked, and the button that ticks them all, or none once all are.
struct SelectAllBar: View {
    let picked: Int
    let count: Int
    let toggle: () -> Void

    init(picked: Int, of count: Int, toggle: @escaping () -> Void) {
        self.picked = picked
        self.count = count
        self.toggle = toggle
    }

    private var symbol: String {
        if picked == 0 { return "circle" }
        return picked == count ? "checkmark.circle.fill" : "minus.circle.fill"
    }

    var body: some View {
        HStack(spacing: 12) {
            Text(picked == 0 ? String(localized: "\(count) titles") : String(localized: "\(picked) of \(count) selected"))
                .font(QuaiFont.headline)
                .monospacedDigit()
                .foregroundStyle(Palette.primaryText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Button(action: toggle) {
                HStack(spacing: 6) {
                    Image(systemName: symbol)
                    Text(picked == count ? String(localized: "Deselect all") : String(localized: "Select all"))
                }
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Palette.accent)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
                .background(Palette.accent.opacity(0.14), in: Capsule())
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 6)
        // Pinned, the titles pass under it: across the sheet, its edges faded into the poster's colors.
        .background {
            Palette.background
                .mask(LinearGradient(
                    stops: [.init(color: .clear, location: 0), .init(color: Palette.background, location: 0.2), .init(color: Palette.background, location: 0.8), .init(color: .clear, location: 1)],
                    startPoint: .top, endPoint: .bottom
                ))
                .padding(.horizontal, -Metrics.gutter)
        }
    }
}

/// A title Free up space can remove, on its own tile: a tap picks it. Its chevron unfolds it, as an activity
/// does, to show each torrent (one, or with its cross-seeds): where it seeds, its ratio and seed time.
struct SeedingOnlyRow: View {
    let item: SeedingOnlyTitle
    let picked: Bool
    let pick: () -> Void
    @State private var unfolded: Bool
    @Environment(\.dynamicTypeSize) private var textSize

    /// `unfolded`: its torrents shown at first (the screenshots); folded otherwise.
    init(item: SeedingOnlyTitle, picked: Bool, unfolded: Bool = false, pick: @escaping () -> Void) {
        self.item = item
        self.picked = picked
        self.pick = pick
        _unfolded = State(initialValue: unfolded)
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 0) {
                Button(action: pick) { summary }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(picked ? [.isSelected] : [])
                Button {
                    withAnimation(.snappy) { unfolded.toggle() }
                } label: {
                    Image(systemName: "chevron.down")
                        .font(.system(.caption, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                        .rotationEffect(.degrees(unfolded ? 180 : 0))
                        .frame(width: 44, height: 60)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(unfolded ? "Hides its torrents" : "Shows its torrents")
            }
            if unfolded {
                SeedingTorrents(torrents: item.torrents)
                    .padding(.trailing, 10)
                    .transition(.opacity)
            }
        }
        .padding(.leading, 10)
        .padding(.vertical, 10)
        .background(picked ? Palette.accent.opacity(0.12) : .clear, in: shape)
        .background(Palette.tile, in: shape)
        .overlay(shape.strokeBorder(picked ? Palette.accent.opacity(0.55) : Palette.separator, lineWidth: picked ? 1.5 : 1))
    }

    /// Its poster, then its name over how many torrents hold it and its seed time; its size and its tick at the end.
    private var summary: some View {
        HStack(spacing: 12) {
            SeedingPoster(item: item, width: 46)
            VStack(alignment: .leading, spacing: 3) {
                Text(item.title)
                    .font(QuaiFont.bodyEmphasized)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                Text(item.detail())
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(2)
                if let seedTime = item.seedTime { SeedTimeLabel(seconds: seedTime) }
                // No room beside the name for a large text.
                if textSize.isAccessibilitySize { size }
            }
            Spacer(minLength: 0)
            if !textSize.isAccessibilitySize { size }
            Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                .font(.system(size: 24))
                .foregroundStyle(picked ? Palette.accent : Palette.tertiaryText)
                .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var size: some View {
        Text(Format.bytes(item.sizeBytes))
            .font(QuaiFont.subheadline.monospacedDigit())
            .fontWeight(.semibold)
            .foregroundStyle(Palette.storage)
            .fixedSize()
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

/// Free up space's top, over the first poster's colors: what comes back, in large, beside the posters, how much
/// of it is ticked, what the list is, and what its clock and a removal mean.
struct FreeUpSpaceSummary: View {
    let list: Components.Schemas.SeedingOnly
    let chosenBytes: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(Format.bytes(list.sizeBytes))
                        .scaledFont(44, weight: .bold, relativeTo: .largeTitle)
                        .monospacedDigit()
                        .tracking(-1)
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                        .foregroundStyle(Palette.primaryText)
                    Text("to win back · \(list.titlesText)")
                        .font(QuaiFont.body)
                        .foregroundStyle(Palette.primaryText)
                }
                Spacer(minLength: 0)
                PosterFan(urls: Array(list.items.posterUrls.prefix(3)))
            }
            ProgressBar(value: list.sizeBytes > 0 ? chosenBytes / list.sizeBytes : 0, color: Palette.accent, height: 8)
                // Select all's bar says how many are ticked, and Remove their size.
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 6) {
                Text("Gone from Radarr and Sonarr, kept only to seed.")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                hint("clock", String(localized: "Seed time: each title's least-seeded torrent."))
                hint("chart.line.uptrend.xyaxis", String(localized: "Removed, their ratio and bonus points stop."))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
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

/// Up to three posters held as a hand of cards, the first in front.
private struct PosterFan: View {
    let urls: [String]

    var body: some View {
        ZStack {
            ForEach(Array(urls.enumerated().reversed()), id: \.element) { index, url in
                PosterThumbnail(url: PosterSize.small.url(url), width: 52) { Palette.poster }
                    .frame(width: 52, height: 78)
                    .rotationEffect(.degrees([0, -12, 12][index]))
                    .offset(x: [0, -22, 22][index], y: index == 0 ? 0 : 4)
                    .shadow(color: Palette.shadow.opacity(0.3), radius: 6, y: 3)
            }
        }
        .padding(.horizontal, urls.count > 1 ? 28 : 0)
        .accessibilityHidden(true)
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
