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

/// The Home's For you tile: large, four ideas' posters, eight on two rows extra large; small, one
/// idea and the titles it comes from. The best ideas, the ones For you lists first. Hidden while
/// Quai Home has no idea. Large, its header opens For you, a poster its title.
struct ForYouTile: View {
    let ideas: [Suggestion]
    var small = false
    /// The rows of posters of a large tile: two, extra large.
    var rows = 1
    /// The header tapped, on a large tile.
    var openList: (() -> Void)?
    /// A poster tapped, on a large tile.
    var open: ((Suggestion) -> Void)?

    static let symbol = SeerrListTile.symbol

    private var shown: [Suggestion] { Self.best(of: ideas, small: small, rows: rows) }
    private var hint: String { String(localized: "Opens For you") }

    /// The ideas a tile shows: the best four on each of its rows, or the best one on a small tile.
    nonisolated static func best(of ideas: [Suggestion], small: Bool, rows: Int = 1) -> [Suggestion] {
        Array(ideas.prefix(small ? 1 : TilePosters.count(rows: rows)))
    }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            // No "Because you watched…" line: four ideas come from many titles, and the posters say enough.
            TileHeaderButton(
                header: TileHeader(title: String(localized: "For you"), systemImage: Self.symbol, color: Palette.library, opens: true),
                hint: hint, open: openList
            )
            TilePosters(posters: shown.map(\.title.tilePoster), rows: rows, open: open.map { open in
                { id in
                    if let idea = shown.first(where: { $0.title.id == id }) { open(idea) }
                }
            })
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .readsAsOneTile(openList == nil, hint: hint)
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
