import SwiftUI

typealias SeerrList = Components.Schemas.SeerrList

/// A Seerr list's tile on the Home (GLOSSARY: Seerr list), under the list's name: large, the first
/// of its titles free to request, four side by side, on two rows extra large; small, the first one.
/// Its header opens the list, a poster its title.
struct SeerrListTile: View {
    let name: String
    /// The list's titles free to request, in Seerr's order.
    let titles: [SearchResult]
    var size = TileSize.large
    /// The header tapped, on a large tile.
    var openList: (() -> Void)?
    /// A poster tapped, on a large tile.
    var open: ((SearchResult) -> Void)?

    /// The symbol of the Seerr lists, For you with them: their tiles, and their button on the Search tab.
    nonisolated static let symbol = "sparkles"

    /// The titles a tile shows: those of the list neither in the library nor requested.
    nonisolated static func free(of list: SeerrList) -> [SearchResult] { list.titles.filter { $0.state == .requestable } }

    private var color: Color { ServiceLook.color("seerr") }
    private var hint: String { String(localized: "Opens \(name)") }

    var body: some View {
        if size == .small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            TileHeaderButton(header: TileHeader(title: name, systemImage: Self.symbol, color: color, opens: true), hint: hint, open: openList)
            TilePosters(posters: titles.map(\.tilePoster), rows: TilePosters.rows(size), open: open.map { open in
                { id in
                    if let title = titles.first(where: { $0.id == id }) { open(title) }
                }
            })
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .readsAsOneTile(openList == nil, hint: hint)
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: name, systemImage: Self.symbol, color: color)
            Spacer(minLength: 8)
            if let first = titles.first {
                HStack(alignment: .center, spacing: 10) {
                    Poster(url: PosterSize.small.url(first.posterUrl), title: first.title, cornerRadius: 8)
                        .frame(width: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(first.title)
                            .font(TileFont.nameEmphasized)
                            .foregroundStyle(TileInk.text)
                            .lineLimit(2)
                        TileCaption(text: first.cardLine)
                    }
                }
                Spacer(minLength: 8)
            }
        }
        .readsAsOneTile(true, hint: hint)
    }
}
