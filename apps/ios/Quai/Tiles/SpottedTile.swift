import SwiftUI

/// The views of the Spotted tile: the four last posters side by side, or the latest title in full with the four before it.
enum SpottedShownAs { case posters, latest }

/// The Home's Spotted tile: large, the posters of the four titles spotted last (eight on two rows,
/// extra large), or the latest one with where and when it was spotted; small, the last one. Large,
/// its header opens Spotted, a poster its title; "Nothing spotted yet" until there is
/// one, as the tile is the way into Spotted.
struct SpottedTile: View {
    let titles: [SpottedTitle]
    var small = false
    var shownAs = SpottedShownAs.posters
    /// An Identification is on its way: the Home reads the tile again every few seconds, and its dot says so.
    var follows = false
    /// The rows of posters of a large tile: two, extra large.
    var rows = 1
    /// The header tapped, on a large tile.
    var openList: (() -> Void)?
    /// A poster tapped, on a large tile.
    var open: ((SpottedTitle) -> Void)?

    /// How many posters a large tile holds in a row.
    nonisolated static let row = TilePosters.row

    private var shown: [SpottedTitle] { Self.latest(of: titles, small: small, shownAs: shownAs, rows: rows) }
    private var hint: String { String(localized: "Opens Spotted") }

    /// A poster tapped, by its title's id.
    private var opening: ((String) -> Void)? {
        open.map { open in
            { id in
                if let spotted = shown.first(where: { $0.id == id }) { open(spotted) }
            }
        }
    }

    /// The titles a tile shows, the latest first: the four spotted last on each of its rows, one more
    /// than four as Latest (the last one in full, four small posters under it), or the last one alone
    /// on a small tile.
    nonisolated static func latest(of titles: [SpottedTitle], small: Bool, shownAs: SpottedShownAs = .posters, rows: Int = 1) -> [SpottedTitle] {
        let count = small ? 1 : shownAs == .latest ? row + 1 : TilePosters.count(rows: rows)
        return Array(SpottedSort.recent.sorted(titles).prefix(count))
    }

    var body: some View {
        if small { smallBody } else if shownAs == .latest, let latest = shown.first { latestBody(latest) } else { largeBody }
    }

    private var header: TileHeader {
        TileHeader(title: String(localized: "Spotted"), systemImage: ServiceLook.symbol("spotarr"), color: ServiceLook.color("spotarr"), opens: true, follows: follows ? true : nil)
    }

    /// The latest title in full: what it is, then where its link comes from and when; the four before it under.
    private func latestBody(_ latest: SpottedTitle) -> some View {
        Tile {
            TileHeaderButton(header: header, hint: hint, open: openList)
            latestTitle(latest)
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .readsAsOneTile(openList == nil, hint: hint)
    }

    /// The latest title, as a button that opens it where the tile's parts open apart.
    @ViewBuilder private func latestTitle(_ latest: SpottedTitle) -> some View {
        if let open {
            Button { open(latest) } label: { latestFacts(latest) }
                .buttonStyle(TileButtonStyle(isPart: true))
        } else {
            latestFacts(latest)
        }
    }

    private func latestFacts(_ latest: SpottedTitle) -> some View {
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
        .contentShape(Rectangle())
    }

    private var largeBody: some View {
        Tile {
            TileHeaderButton(header: header, hint: hint, open: openList)
            if shown.isEmpty { TileCaption(text: Self.nothingYet) }
            TilePosters(posters: shown.map { TilePoster(id: $0.id, title: $0.title.title, posterUrl: $0.title.posterUrl, line: $0.title.cardLine, short: $0.title.shortCardLine) }, rows: rows, open: opening)
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .readsAsOneTile(openList == nil, hint: hint)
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
