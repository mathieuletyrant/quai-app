import SwiftUI

/// What the Home's Library tiles say: the latest titles added, how many this week, how many wanted.
struct LibraryHighlights {
    /// The latest titles added to Radarr or Sonarr, newest first, at most 4.
    let latest: [LibraryItem]
    /// Added in the last 7 days.
    let addedThisWeek: Int
    /// Monitored, out, and still without their file (the Library's Wanted chip).
    let wanted: Int
    /// The first of them, for the large Wanted tile: at most 3.
    let wantedItems: [LibraryItem]

    var isEmpty: Bool { latest.isEmpty }

    /// One pass over the library: it can hold thousands of titles, and Home works this out at each drawing.
    init(_ items: [LibraryItem], now: Date = .now) {
        let weekAgo = now.addingTimeInterval(-7 * 24 * 3600).timeIntervalSince1970
        var latest: [LibraryItem] = []
        var addedThisWeek = 0
        var wantedItems: [LibraryItem] = []
        var wanted = 0
        for item in items {
            if let addedAt = item.addedAt {
                if addedAt >= weekAgo { addedThisWeek += 1 }
                // After those added at the same time: a tie keeps the library's order.
                let place = latest.firstIndex { ($0.addedAt ?? 0) < addedAt } ?? latest.endIndex
                if place < 4 { latest.insert(item, at: place) }
                if latest.count > 4 { latest.removeLast() }
            }
            if item.status == .wanted {
                wanted += 1
                if wantedItems.count < 3 { wantedItems.append(item) }
            }
        }
        self.latest = latest
        self.addedThisWeek = addedThisWeek
        self.wanted = wanted
        self.wantedItems = wantedItems
    }

    /// "4 this week", or the latest title's caption when none came this week.
    var recentCaption: String {
        if addedThisWeek > 0 { return "\(addedThisWeek) this week" }
        return latest.first?.caption ?? ""
    }

    /// "titles missing", "title missing", "Nothing missing".
    static func wantedCaption(_ wanted: Int) -> String {
        switch wanted {
        case 0: "Nothing missing"
        case 1: "title missing"
        default: "titles missing"
        }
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

/// Up to three posters, the newest in front, the others tilted behind it.
private struct PosterFan: View {
    let items: [LibraryItem]

    private struct Layer: Identifiable {
        let item: LibraryItem
        let angle: Double
        let offset: CGFloat
        var id: String { item.id }
    }

    /// Back to front: the oldest first, so the newest is drawn last.
    private var layers: [Layer] {
        let placements: [(angle: Double, offset: CGFloat)] = [(0, 0), (8, 22), (-8, -22)]
        return zip(items, placements).map { Layer(item: $0.0, angle: $0.1.angle, offset: $0.1.offset) }.reversed()
    }

    var body: some View {
        ZStack {
            ForEach(layers) { layer in
                // Only the front poster falls back to its title: behind, it would peek out cut.
                Poster(url: PosterSize.small.url(layer.item.posterUrl), title: layer.angle == 0 ? layer.item.title : "", cornerRadius: 8)
                    .frame(width: 48)
                    .shadow(color: Palette.shadow.opacity(0.45), radius: 6, y: 3)
                    .rotationEffect(.degrees(layer.angle))
                    .offset(x: layer.offset, y: layer.angle == 0 ? 0 : 4)
            }
        }
        .frame(height: 76)
    }
}

/// Small, a square: how many titles Radarr and Sonarr are still looking for, in large. Large: how
/// many, then the first of them.
struct WantedTile: View {
    let highlights: LibraryHighlights
    var small = true

    private var count: Int { highlights.wanted }
    private var color: Color { count == 0 ? Palette.ok : Palette.wantedText }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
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
                            .lineLimit(1)
                        TileCaption(text: item.caption)
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's wanted in the Library")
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
                TileFigure(count: count, color: color, caption: LibraryHighlights.wantedCaption(count))
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's wanted in the Library")
    }
}
