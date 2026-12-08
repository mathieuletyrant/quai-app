import SwiftUI

typealias SeedingOnlyTitle = Components.Schemas.SeedingOnlyTitle
typealias SeedingTorrent = Components.Schemas.SeedingTorrent

extension Components.Schemas.SeedingTorrent: Identifiable {
    var id: String { hash }

    /// "tracker.c411.org · ratio 0.53 · seeded 41 days": where it seeds, how far, and for how long
    /// (none from a Quai Home before seed times).
    func detail(locale: Locale = .current) -> String {
        let shown = "ratio " + ratio.formatted(.number.precision(.fractionLength(2)).locale(locale))
        let seeded = seedingSeconds.map { "seeded " + Format.seedTime($0) }
        return [tracker, shown, seeded].compactMap(\.self).joined(separator: " · ")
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

    /// Its seed time (GLOSSARY): the shortest of its torrents', the one a tracker may still count on
    /// seeding (often a cross-seed added since: qBittorrent leaves pauses out, so not always the newest);
    /// none from a Quai Home before seed times.
    var seedTime: Double? { torrents.compactMap(\.seedingSeconds).min() }

    /// A series' title names its season or episode after a "·" ("Andor · Season 1"): a TV; a film otherwise.
    var symbol: String { title.contains(" · ") ? "tv" : "film" }

    /// How many torrents hold it, and why: "1 torrent", "2 torrents · Cleanuparr found it unlinked".
    /// Where each seeds, its ratio and seed time unfold in `SeedingTorrents`, one or several alike.
    func detail() -> String {
        let count = "\(torrents.count) torrent\(torrents.count == 1 ? "" : "s")"
        return [count, whyText].compactMap(\.self).joined(separator: " · ")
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
        "\(Format.bytes(sizeBytes)) only seed, for \(titlesText) you no longer have"
    }

    /// "5 titles", "1 title"
    var titlesText: String { "\(items.count) title\(items.count == 1 ? "" : "s")" }

    /// What may be missing, and why; none when everything answered.
    var note: String? {
        let needed = unavailable.filter { $0 != .cleanuparr }
        if !needed.isEmpty {
            let names = needed.map { ServiceLook.name($0.rawValue) }.joined(separator: " and ")
            // Silent, a service keeps the titles of the check before: the note says since when.
            let since = (unavailableSince ?? []).filter { needed.contains($0.service) }.map(\.since).min()
            if let since, !items.isEmpty {
                let time = Date(timeIntervalSince1970: since).formatted(date: .omitted, time: .shortened)
                return "\(names) didn't answer since \(time): the titles are as they were then. Tap Refresh to try again."
            }
            return "\(names) didn't answer: nothing is listed, Quai can't be sure what the library holds. Tap Refresh to try again."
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
    @State private var refreshing = false
    @State private var failure: String?
    @State private var freed: Components.Schemas.SpaceFreed?

    private var list: Components.Schemas.SeedingOnly? { connection.seedingOnly }
    private var items: [SeedingOnlyTitle] { list?.items ?? [] }
    private var chosen: [SeedingOnlyTitle] { items.filter { picked.contains($0.id) } }
    private var chosenBytes: Double { chosen.reduce(0) { $0 + $1.sizeBytes } }

    var body: some View {
        // Every minute: a sheet left open doesn't say "now" for a quarter of an hour.
        TimelineView(.everyMinute) { context in
            page.sheetBar("Free up space", subtitle: list?.checkedText(now: context.date) ?? "Titles no longer in Radarr or Sonarr")
        }
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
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
                if let list, !list.items.isEmpty {
                    FreeUpSpaceSummary(list: list)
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
                        GroupedSection {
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
            Text("They leave qBittorrent with their files: \(Format.bytes(chosenBytes)) back. Their trackers' ratio and bonus points stop growing.\n\n\(chosen.goingNames())")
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
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    Text(Format.bytes(item.sizeBytes))
                        .font(QuaiFont.subheadline.monospacedDigit())
                        .fontWeight(.semibold)
                        .foregroundStyle(Palette.storage)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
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
                .font(.system(size: 11, weight: .semibold))
            Text(Format.seedTime(seconds, short: true))
                .monospacedDigit()
        }
        .font(QuaiFont.caption)
        .foregroundStyle(Palette.tertiaryText)
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("seeded \(Format.seedTime(seconds))")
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
                        .font(.system(size: 24, weight: .bold))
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
                hint("clock", "Seed time: each title's least-seeded torrent.")
                hint("chart.line.uptrend.xyaxis", "Removed, their ratio and bonus points stop.")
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
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Palette.storage)
                .frame(width: 16)
            Text(text)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.primaryText.opacity(0.8))
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// The large Storage tile's line while anything only seeds: what comes back, opening Free up space.
/// Orange with the tile while the disk is low.
struct FreeUpSpaceLine: View {
    let list: Components.Schemas.SeedingOnly
    var isLow = false
    let open: () -> Void

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.up.circle")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(color)
                Text("\(Text(Format.bytes(list.sizeBytes)).fontWeight(.semibold).foregroundStyle(color)) to win back · \(list.titlesText)")
                    .font(QuaiFont.caption)
                    .monospacedDigit()
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 8)
                Text("Free up space")
                    .font(QuaiFont.caption.weight(.semibold))
                    .foregroundStyle(color)
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens Free up space")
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
