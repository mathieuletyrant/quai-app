import SwiftUI

typealias IncompleteCollection = Components.Schemas.IncompleteCollection

extension IncompleteCollection: Identifiable {
    /// The collection its screen opens.
    var ref: CollectionRef { CollectionRef(id: id, name: name) }
    /// The wide picture shown for it: the missing movie's, the collection's, else a poster, cropped.
    var picture: URL? { PosterSize.page.url(backdropUrl ?? posterUrl) }
    /// "2/5", read aloud as "2 of 5".
    var spoken: String { String(localized: "\(have) of \(total)") }
}

/// The Collections tile (GLOSSARY: Collection): those of the library with a movie missing, the last one out first.
/// Large, two side by side, on two rows extra large, each opening its collection, and its header the list; small,
/// the first one, and the whole tile opens the list.
struct CollectionsTile: View {
    let collections: [IncompleteCollection]
    var size = TileSize.large
    /// The header tapped, on a large tile.
    var openList: (() -> Void)?
    /// A collection tapped, on a large tile.
    var open: ((IncompleteCollection) -> Void)?

    nonisolated static let symbol = "square.stack.fill"
    /// How many a row holds.
    nonisolated static let row = 2

    /// The collections a tile shows, row by row.
    nonisolated static func lines(of collections: [IncompleteCollection], size: TileSize) -> [[IncompleteCollection]] {
        TilePosters.lines(of: collections, rows: TilePosters.rows(size), row: row)
    }

    private var title: String { HomeTile.collections.title }
    private var color: Color { ServiceLook.color("seerr") }
    private var hint: String { String(localized: "Opens \(title)") }

    var body: some View {
        if size == .small { smallBody } else { largeBody }
    }

    private var largeBody: some View {
        Tile {
            TileHeaderButton(
                header: TileHeader(title: title, systemImage: Self.symbol, color: color, detail: "\(collections.count)", opens: true),
                hint: hint, open: openList
            )
            VStack(spacing: 16) {
                ForEach(Self.lines(of: collections, size: size), id: \.first?.id) { line in
                    HStack(alignment: .top, spacing: 14) {
                        ForEach(line) { cell($0) }
                        // Two columns, even for one: a picture keeps its size.
                        if line.count < Self.row { Color.clear.frame(maxWidth: .infinity, maxHeight: 0) }
                    }
                }
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .readsAsOneTile(openList == nil, hint: hint)
    }

    @ViewBuilder private func cell(_ collection: IncompleteCollection) -> some View {
        if let open {
            Button { open(collection) } label: { card(collection) }
                .buttonStyle(TileButtonStyle(isPart: true))
        } else {
            card(collection)
        }
    }

    private func card(_ collection: IncompleteCollection) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Poster(url: collection.picture, title: collection.missing, cornerRadius: 12, ratio: 1.6)
                .overlay(alignment: .topLeading) {
                    if collection.isNew { NewMovieMark().padding(7) }
                }
            VStack(alignment: .leading, spacing: 2) {
                CollectionHeading(collection: collection)
                Text(collection.missing)
                    .font(TileFont.caption)
                    .foregroundStyle(TileInk.muted)
                    .lineLimit(1)
            }
            CollectionBar(collection: collection)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: title, systemImage: Self.symbol, color: color)
            Spacer(minLength: 8)
            if let first = collections.first {
                Poster(url: first.picture, title: first.missing, cornerRadius: 10, ratio: 2.4)
                Spacer(minLength: 8)
                CollectionHeading(collection: first)
                CollectionBar(collection: first).padding(.top, 6)
            }
        }
        .readsAsOneTile(true, hint: hint)
    }
}

/// A collection's name, and how many of its movies the library has: "Dune", "2/3".
struct CollectionHeading: View {
    let collection: IncompleteCollection

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(collection.name)
                .foregroundStyle(TileInk.text)
                .lineLimit(1)
            Spacer(minLength: 0)
            HStack(spacing: 0) {
                Text(verbatim: "\(collection.have)").foregroundStyle(Palette.ok)
                Text(verbatim: "/\(collection.total)").foregroundStyle(TileInk.faint)
            }
            .monospacedDigit()
            .fixedSize()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(collection.spoken)
        }
        .font(TileFont.captionEmphasized)
    }
}

/// How much of a collection the library has: a segment for each movie, green for those it has. A long collection is
/// one bar: its segments would be too thin to tell apart.
struct CollectionBar: View {
    let collection: IncompleteCollection

    /// The most segments a small tile's bar has room for.
    nonisolated static let segments = 12

    var body: some View {
        Group {
            if collection.total <= Self.segments {
                HStack(spacing: 3) {
                    ForEach(0..<collection.total, id: \.self) { place in
                        Capsule().fill(place < collection.have ? Palette.ok : Palette.raised)
                    }
                }
            } else {
                GeometryReader { bar in
                    Capsule().fill(Palette.raised)
                    Capsule().fill(Palette.ok)
                        .frame(width: bar.size.width * Double(collection.have) / Double(collection.total))
                }
            }
        }
        .frame(height: 5)
        .accessibilityHidden(true)
    }
}

/// "New": the missing movie shown just came out.
struct NewMovieMark: View {
    var body: some View {
        Text(String(localized: "New.movie", defaultValue: "New"))
            .font(TileFont.captionEmphasized)
            .foregroundStyle(Palette.background)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(ServiceLook.color("seerr"), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}
