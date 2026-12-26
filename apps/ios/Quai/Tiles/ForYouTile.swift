import SwiftUI

typealias Suggestion = Components.Schemas.Suggestion

extension Suggestion: Identifiable {
    var id: String { title.id }
}

/// Why an idea is listed, in words (GLOSSARY: For you).
enum Because {
    /// "Because you added Dune", "… Dune and Arrival", "… Dune, Arrival and The Bear",
    /// "… Dune, Arrival and 3 more" ("Because you watched …" for titles watched); nil without a title.
    static func line(_ titles: [String], watched: Bool = false) -> String? {
        guard let first = titles.first else { return nil }
        let named: String = switch titles.count {
        case 1: first
        case 2: String(localized: "\(first) and \(titles[1])")
        case 3: String(localized: "\(first), \(titles[1]) and \(titles[2])")
        default: String(localized: "\(first), \(titles[1]) and \(titles.count - 2) more")
        }
        return watched ? String(localized: "Because you watched \(named)") : String(localized: "Because you added \(named)")
    }

    /// Why ideas are listed: the titles watched behind them when there are some (they weigh more),
    /// else the titles added.
    static func line(for ideas: [Suggestion]) -> String? {
        let watched = unique(ideas.flatMap { $0.watched ?? [] })
        return watched.isEmpty ? line(sources(of: ideas)) : line(watched, watched: true)
    }

    static func line(for idea: Suggestion) -> String? { line(for: [idea]) }

    /// The titles added behind the ideas shown, each once, in the ideas' order.
    static func sources(of ideas: [Suggestion]) -> [String] { unique(ideas.flatMap(\.because)) }

    private static func unique(_ titles: [String]) -> [String] {
        var once: [String] = []
        for title in titles where !once.contains(title) {
            once.append(title)
        }
        return once
    }
}

/// The Home's For you tile: large, four ideas' posters; small, one idea and the titles it comes
/// from. The best ideas, the ones For you lists first. Hidden while Quai Home has no idea.
struct ForYouTile: View {
    let ideas: [Suggestion]
    var small = false

    static let symbol = "sparkle"

    private var shown: [Suggestion] { Self.best(of: ideas, small: small) }

    /// The ideas a tile shows: the best four, or the best one on a small tile.
    nonisolated static func best(of ideas: [Suggestion], small: Bool) -> [Suggestion] { Array(ideas.prefix(small ? 1 : 4)) }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            // No "Because you watched…" line: four ideas come from many titles, and the posters say enough.
            TileHeader(title: String(localized: "For you"), systemImage: Self.symbol, color: Palette.library, opens: true)
            HStack(alignment: .top, spacing: 10) {
                ForEach(shown) { idea in
                    VStack(alignment: .leading, spacing: 4) {
                        Poster(url: PosterSize.small.url(idea.title.posterUrl), title: idea.title.title, cornerRadius: 8)
                        Text(idea.title.title)
                            .font(TileFont.captionEmphasized)
                            .foregroundStyle(TileInk.text)
                            .lineLimit(1)
                        // A quarter of the tile: "★ 7.1 · 2006" when it fits, else the year alone,
                        // never a year cut to "20…".
                        ViewThatFits(in: .horizontal) {
                            Text(idea.title.cardLine)
                            Text(idea.title.shortCardLine)
                        }
                        .font(TileFont.caption)
                        .foregroundStyle(TileInk.muted)
                        .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .largestTextSizeInFixedRoom()
                }
                // Four columns, however many ideas: a poster keeps its size.
                ForEach(shown.count..<4, id: \.self) { _ in
                    Color.clear.frame(maxWidth: .infinity)
                }
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens For you")
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: String(localized: "For you"), systemImage: Self.symbol, color: Palette.library)
            Spacer(minLength: 8)
            if let first = shown.first {
                HStack(alignment: .center, spacing: 10) {
                    Poster(url: PosterSize.small.url(first.title.posterUrl), title: first.title.title, cornerRadius: 8)
                        .frame(width: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(first.title.title)
                            .font(TileFont.nameEmphasized)
                            .foregroundStyle(TileInk.text)
                            .lineLimit(2)
                        TileCaption(text: first.title.cardLine)
                    }
                }
                Spacer(minLength: 8)
                if let because = Because.line(for: first) {
                    TileCaption(text: because)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens For you")
    }
}
