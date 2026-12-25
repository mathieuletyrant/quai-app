import SwiftUI

/// The Home's Spotted tile: large, the posters of the four titles spotted last; small, the last
/// one; "Nothing spotted yet" until there is one, as the tile is the way into Spotted.
struct SpottedTile: View {
    let titles: [SpottedTitle]
    var small = false
    /// An Identification is on its way: the Home reads the tile again every few seconds, and its dot says so.
    var follows = false

    private var shown: [SpottedTitle] { Self.latest(of: titles, small: small) }

    /// The titles a tile shows: the four spotted last, the latest first, or the last one on a small tile.
    nonisolated static func latest(of titles: [SpottedTitle], small: Bool) -> [SpottedTitle] {
        Array(SpottedSort.recent.sorted(titles).prefix(small ? 1 : 4))
    }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: "Spotted", systemImage: ServiceLook.symbol("spotarr"), color: ServiceLook.color("spotarr"), opens: true, follows: follows ? true : nil)
            if shown.isEmpty { TileCaption(text: Self.nothingYet) }
            HStack(alignment: .top, spacing: 10) {
                ForEach(shown) { spotted in
                    VStack(alignment: .leading, spacing: 4) {
                        Poster(url: PosterSize.small.url(spotted.title.posterUrl), title: spotted.title.title, cornerRadius: 8)
                        Text(spotted.title.title)
                            .font(TileFont.captionEmphasized)
                            .foregroundStyle(TileInk.text)
                            .lineLimit(1)
                        // A quarter of the tile: "★ 7.1 · 2006" when it fits, else the year alone.
                        ViewThatFits(in: .horizontal) {
                            Text(spotted.title.cardLine)
                            Text(spotted.title.shortCardLine)
                        }
                        .font(TileFont.caption)
                        .foregroundStyle(TileInk.muted)
                        .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .largestTextSizeInFixedRoom()
                }
                // Four columns, however many titles: a poster keeps its size.
                ForEach(shown.count..<4, id: \.self) { _ in
                    Color.clear.frame(maxWidth: .infinity)
                }
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Spotted")
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Spotted", systemImage: ServiceLook.symbol("spotarr"), color: ServiceLook.color("spotarr"), follows: follows ? true : nil)
            Spacer(minLength: 8)
            if let last = shown.first {
                HStack(alignment: .center, spacing: 10) {
                    Poster(url: PosterSize.small.url(last.title.posterUrl), title: last.title.title, cornerRadius: 8)
                        .frame(width: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(last.title.title)
                            .font(TileFont.nameEmphasized)
                            .foregroundStyle(TileInk.text)
                            .lineLimit(2)
                        TileCaption(text: last.title.cardLine)
                    }
                }
                Spacer(minLength: 8)
            } else {
                TileCaption(text: Self.nothingYet)
                Spacer(minLength: 8)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Spotted")
    }

    /// What the tile says in a home whose Spotarr has found no title yet.
    static let nothingYet = "Nothing spotted yet"
}
