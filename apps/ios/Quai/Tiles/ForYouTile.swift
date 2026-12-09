import SwiftUI

typealias Suggestion = Components.Schemas.Suggestion

extension Suggestion: Identifiable {
    var id: String { title.id }
}

/// Why an idea is listed, in words (GLOSSARY: For you).
enum Because {
    /// "Because you added Dune", "… Dune and Arrival", "… Dune, Arrival and The Bear",
    /// "… Dune, Arrival and 3 more"; nil without a title.
    static func line(_ titles: [String]) -> String? {
        guard let first = titles.first else { return nil }
        let named: String = switch titles.count {
        case 1: first
        case 2: "\(first) and \(titles[1])"
        case 3: "\(first), \(titles[1]) and \(titles[2])"
        default: "\(first), \(titles[1]) and \(titles.count - 2) more"
        }
        return "Because you added \(named)"
    }

    /// The titles behind the ideas shown, each once, in the ideas' order.
    static func sources(of ideas: [Suggestion]) -> [String] {
        var titles: [String] = []
        for title in ideas.flatMap(\.because) where !titles.contains(title) {
            titles.append(title)
        }
        return titles
    }
}

/// The Home's For you tile: large, four ideas' posters and the titles they come from; small, the
/// first idea. Hidden while Quai Home has no idea.
struct ForYouTile: View {
    let ideas: [Suggestion]
    var small = false

    static let symbol = "sparkle"

    private var shown: [Suggestion] { Array(ideas.prefix(4)) }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: "For you", systemImage: Self.symbol, color: Palette.library, opens: true)
            if let because = Because.line(Because.sources(of: shown)) {
                TileCaption(text: because)
            }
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
            TileHeader(title: "For you", systemImage: Self.symbol, color: Palette.library)
            Spacer(minLength: 8)
            if let first = ideas.first {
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
                if let because = Because.line(first.because) {
                    TileCaption(text: because)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens For you")
    }
}
