import SwiftUI

/// What the Home's Library tiles say: the latest titles added, how many this week, how many wanted
/// and how many not out yet.
struct LibraryHighlights {
    /// The latest titles added to Radarr or Sonarr, newest first, at most 4.
    let latest: [LibraryItem]
    /// Added in the last 7 days.
    let addedThisWeek: Int
    /// Monitored, out, and still without their file (the Library's Wanted chip).
    let wanted: Int
    /// The first of them, for the large Wanted tile: at most 3.
    let wantedItems: [LibraryItem]
    /// Monitored, nothing to look for yet (the Library's Not out yet chip).
    let notOutYet: Int

    var isEmpty: Bool { latest.isEmpty }

    /// One pass over the library: it can hold thousands of titles (`HighlightsShown` keeps it for the Home).
    init(_ items: [LibraryItem], now: Date = .now) {
        let weekAgo = now.addingTimeInterval(-7 * 24 * 3600).timeIntervalSince1970
        var latest: [LibraryItem] = []
        var addedThisWeek = 0
        var wantedItems: [LibraryItem] = []
        var wanted = 0
        var notOutYet = 0
        for item in items {
            if let addedAt = item.addedAt {
                if addedAt >= weekAgo { addedThisWeek += 1 }
                // After those added at the same time: a tie keeps the library's order.
                let place = latest.firstIndex { ($0.addedAt ?? 0) < addedAt } ?? latest.endIndex
                if place < 4 { latest.insert(item, at: place) }
                if latest.count > 4 { latest.removeLast() }
            }
            if LibraryFilter.notOutYet.includes(item) { notOutYet += 1 }
            if item.status == .wanted {
                wanted += 1
                if wantedItems.count < 3 { wantedItems.append(item) }
            }
        }
        self.latest = latest
        self.addedThisWeek = addedThisWeek
        self.wanted = wanted
        self.wantedItems = wantedItems
        self.notOutYet = notOutYet
    }

    /// "4 this week", or the latest title's caption when none came this week.
    var recentCaption: String {
        if addedThisWeek > 0 { return "\(addedThisWeek) this week" }
        return latest.first?.caption ?? ""
    }

    /// "12 not out yet"; nil when there is none, and the Wanted tile says nothing of them.
    var notOutYetText: String? { notOutYet == 0 ? nil : "\(notOutYet) not out yet" }

    /// "titles missing", "title missing", "Nothing missing".
    static func wantedCaption(_ wanted: Int) -> String {
        switch wanted {
        case 0: "Nothing missing"
        case 1: "title missing"
        default: "titles missing"
        }
    }
}

/// The library's highlights, kept between two drawings of the Home, which asks for them several times in
/// each: worked out again only when the library changes, or after an hour, as the week goes on. Comparing
/// the same library costs nothing while its storage is shared.
@MainActor
final class HighlightsShown {
    private static let keptFor: TimeInterval = 3600

    private struct Shown {
        let items: [LibraryItem]
        let at: Date
        let highlights: LibraryHighlights
    }

    private var shown: Shown?
    /// How many times they were worked out, for the tests.
    private(set) var workings = 0

    func of(_ items: [LibraryItem], now: Date = .now) -> LibraryHighlights {
        if let shown, now.timeIntervalSince(shown.at) < Self.keptFor, shown.items == items { return shown.highlights }
        let highlights = LibraryHighlights(items, now: now)
        shown = Shown(items: items, at: now, highlights: highlights)
        workings += 1
        return highlights
    }
}

/// Small, a square: the three latest posters fanned out, the newest title and how many came this
/// week. Large: the four latest side by side, each with its title.
struct RecentlyAddedTile: View {
    let highlights: LibraryHighlights
    var small = true

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: "Recently added", systemImage: "sparkles", color: Palette.library, detail: highlights.recentCaption, opens: true)
            HStack(alignment: .top, spacing: 10) {
                ForEach(highlights.latest) { item in
                    VStack(alignment: .leading, spacing: 6) {
                        Poster(url: PosterSize.small.url(item.posterUrl), title: item.title, cornerRadius: 8)
                        Text(item.title)
                            .font(TileFont.captionEmphasized)
                            .foregroundStyle(TileInk.text)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .largestTextSizeInFixedRoom()
                }
                // Four columns, however many titles: a poster keeps its size.
                ForEach(highlights.latest.count..<4, id: \.self) { _ in
                    Color.clear.frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the Library")
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Recently added", systemImage: "sparkles", color: Palette.library)
            // Small enough to stay a square on the narrowest Home (iPhone Duo closed).
            Spacer(minLength: 4)
            PosterFan(items: highlights.latest)
                .frame(maxWidth: .infinity)
            Spacer(minLength: 4)
            Text(highlights.latest.first?.title ?? "")
                .font(TileFont.nameEmphasized)
                .foregroundStyle(TileInk.text)
                .lineLimit(1)
            TileCaption(text: highlights.recentCaption)
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the Library")
    }
}

/// Up to three posters, the first in front, the others tilted behind it.
private struct PosterFan: View {
    let items: [LibraryItem]
    /// The front poster's width, and how far the others show on its sides.
    var width: CGFloat = 48
    var spread: CGFloat = 22

    private struct Layer: Identifiable {
        let item: LibraryItem
        let angle: Double
        let offset: CGFloat
        var id: String { item.id }
    }

    /// Back to front: the first item is drawn last, so it sits in front.
    private var layers: [Layer] {
        let placements: [(angle: Double, offset: CGFloat)] = [(0, 0), (8, spread), (-8, -spread)]
        return zip(items, placements).map { Layer(item: $0.0, angle: $0.1.angle, offset: $0.1.offset) }.reversed()
    }

    var body: some View {
        ZStack {
            ForEach(layers) { layer in
                // Only the front poster falls back to its title: behind, it would peek out cut.
                Poster(url: PosterSize.small.url(layer.item.posterUrl), title: layer.angle == 0 ? layer.item.title : "", cornerRadius: 8)
                    .frame(width: width)
                    .shadow(color: Palette.shadow.opacity(0.45), radius: 6, y: 3)
                    .rotationEffect(.degrees(layer.angle))
                    .offset(x: layer.offset, y: layer.angle == 0 ? 0 : 4)
            }
        }
        // The poster, and what the tilted ones stand out by.
        .frame(height: width * 1.5 + 4)
    }
}

/// Small, a square: how many titles Radarr and Sonarr are still looking for, in large, beside the
/// first of them fanned out. Large: how many, then the first of them.
struct WantedTile: View {
    let highlights: LibraryHighlights
    var small = true
    /// Large, its own tile; unframed, the top of a `SplitTile` over the Not out yet line.
    var framed = true

    private var count: Int { highlights.wanted }
    private var color: Color { count == 0 ? Palette.ok : Palette.wantedText }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile(framed: framed) {
            TileHeader(title: "Wanted", systemImage: "magnifyingglass", color: color, detail: count == 0 ? "Nothing missing" : "\(count) missing", opens: true)
            if highlights.wantedItems.isEmpty {
                Label("Everything wanted is in the library", systemImage: "checkmark.circle.fill")
                    .font(TileFont.name)
                    .foregroundStyle(Palette.ok)
            }
            ForEach(highlights.wantedItems) { item in
                HStack(spacing: 12) {
                    PosterThumbnail(url: PosterSize.small.url(item.posterUrl), width: 32, cornerRadius: 6) {
                        SymbolSquare(systemImage: "film", color: TileInk.muted, size: 32)
                    }
                    .frame(width: 32, height: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title)
                            .font(TileFont.nameEmphasized)
                            .foregroundStyle(TileInk.text)
                            .oneLineUnlessLarge()
                        TileCaption(text: item.caption)
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's wanted in the Library")
    }

    @ViewBuilder private var wantedPosters: some View {
        let shown = highlights.wantedItems.prefix(Self.posters(beside: count))
        if !shown.isEmpty {
            PosterFan(items: Array(shown), width: 40, spread: shown.count > 1 ? 14 : 0)
                // The fan's tilted sides don't count in its own width.
                .frame(width: shown.count > 1 ? 76 : 40)
        }
    }

    /// How many posters fit beside the count on half the Home's width: the number always shows whole.
    nonisolated static func posters(beside count: Int) -> Int {
        switch count {
        case ..<1: 0
        case ..<100: 3
        case ..<1000: 1
        default: 0
        }
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Wanted", systemImage: "magnifyingglass", color: color)
            Spacer(minLength: 8)
            if count == 0 {
                VStack(alignment: .leading, spacing: 2) {
                    Image(systemName: "checkmark.circle.fill")
                        .font(TileFont.figureSymbol)
                        .foregroundStyle(color)
                    TileCaption(text: LibraryHighlights.wantedCaption(count))
                }
            } else {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .bottom, spacing: 0) {
                        TileCount(count: count, color: color)
                        Spacer(minLength: 4)
                        wantedPosters
                    }
                    TileCaption(text: LibraryHighlights.wantedCaption(count))
                }
            }
            if let notOutYet = highlights.notOutYetText { TileCaption(text: notOutYet) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's wanted in the Library")
    }
}

/// The Wanted tile as the Home opens it, on the Library's Wanted; large, while titles aren't out yet,
/// its line opens those.
struct WantedTileButtons: View {
    let highlights: LibraryHighlights
    let small: Bool
    let open: (LibraryFilter) -> Void

    /// The line under the tile, and the filter it opens; nil without one, the whole tile opening Wanted.
    var line: (text: String, opens: LibraryFilter)? {
        guard !small, let text = highlights.notOutYetText else { return nil }
        return (text, .notOutYet)
    }

    var body: some View {
        if let line {
            SplitTile {
                Button { open(.wanted) } label: { WantedTile(highlights: highlights, small: false, framed: false) }
                    .buttonStyle(TileButtonStyle(isPart: true))
            } line: {
                NotOutYetLine(text: line.text) { open(line.opens) }
            }
        } else {
            Button { open(.wanted) } label: { WantedTile(highlights: highlights, small: small) }
                .buttonStyle(TileButtonStyle())
        }
    }
}

/// The large Wanted tile's line while titles aren't out yet: how many, opening them in the Library.
struct NotOutYetLine: View {
    let text: String
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "clock")
                    .font(TileFont.symbol)
                    .foregroundStyle(TileInk.muted)
                TileCaption(text: text)
                Spacer(minLength: 8)
                TileChevron()
            }
            .tileLine()
        }
        .buttonStyle(TileButtonStyle(isPart: true))
        .accessibilityHint("Opens what's not out yet in the Library")
    }
}
