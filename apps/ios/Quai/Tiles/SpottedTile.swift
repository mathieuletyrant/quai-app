import SwiftUI

/// The views of the Spotted tile: the four last posters side by side, or the latest title in full with the four before it.
enum SpottedShownAs { case posters, latest }

/// The Home's Spotted tile: large, the posters of the four titles spotted last, or the latest one
/// with where and when it was spotted; small, the last one; "Nothing spotted yet" until there is
/// one, as the tile is the way into Spotted.
struct SpottedTile: View {
    let titles: [SpottedTitle]
    var small = false
    var shownAs = SpottedShownAs.posters
    /// An Identification is on its way: the Home reads the tile again every few seconds, and its dot says so.
    var follows = false

    /// How many posters a large tile holds in a row.
    nonisolated static let row = 4

    private var shown: [SpottedTitle] { Self.latest(of: titles, small: small, shownAs: shownAs) }

    /// The titles a tile shows, the latest first: the four spotted last, one more as Latest (the last
    /// one in full, four small posters under it), or the last one alone on a small tile.
    nonisolated static func latest(of titles: [SpottedTitle], small: Bool, shownAs: SpottedShownAs = .posters) -> [SpottedTitle] {
        let count = small ? 1 : shownAs == .latest ? row + 1 : row
        return Array(SpottedSort.recent.sorted(titles).prefix(count))
    }

    var body: some View {
        if small { smallBody } else if shownAs == .latest, let latest = shown.first { latestBody(latest) } else { largeBody }
    }

    private var header: some View {
        TileHeader(title: String(localized: "Spotted"), systemImage: ServiceLook.symbol("spotarr"), color: ServiceLook.color("spotarr"), opens: true, follows: follows ? true : nil)
    }

    /// The latest title in full: what it is, then where its link comes from and when; the four before it under.
    private func latestBody(_ latest: SpottedTitle) -> some View {
        Tile {
            header
            HStack(alignment: .top, spacing: 14) {
                Poster(url: PosterSize.small.url(latest.title.posterUrl), title: latest.title.title, cornerRadius: 10)
                    .frame(width: 104)
                VStack(alignment: .leading, spacing: 4) {
                    Text(latest.title.title)
                        .font(TileFont.headline)
                        .foregroundStyle(TileInk.text)
                        .lineLimit(2)
                    TileCaption(text: latest.factsLine)
                    TileCaption(text: latest.sourceLine())
                    Spacer(minLength: 8)
                    HStack(spacing: 8) {
                        ForEach(shown.dropFirst()) { spotted in
                            Poster(url: PosterSize.small.url(spotted.title.posterUrl), title: spotted.title.title, cornerRadius: 6)
                                .frame(width: 40)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Spotted")
    }

    private var largeBody: some View {
        Tile {
            header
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
                ForEach(shown.count..<Self.row, id: \.self) { _ in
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
            TileHeader(title: String(localized: "Spotted"), systemImage: ServiceLook.symbol("spotarr"), color: ServiceLook.color("spotarr"), follows: follows ? true : nil)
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
    static let nothingYet = String(localized: "Nothing spotted yet")
}
