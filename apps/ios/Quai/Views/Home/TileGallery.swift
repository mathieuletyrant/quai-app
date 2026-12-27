import SwiftUI

/// The tile gallery (GLOSSARY): every kind of tile with each of its views, drawn as the Home would
/// draw it now, at the size chosen at its top, to add to the board on screen as it is drawn. The
/// size a tile has on the Home is marked; another one gives it that size. Views that draw the same
/// now are one tile, under its kind's name alone. Under Seerr, a tile for each Seerr list, and For you.
struct TileGallery<Preview: View>: View {
    let layout: HomeLayout
    /// Whether a kind's views draw differently now.
    let differ: (HomeTile) -> Bool
    /// Whether a view is offered at all: a service tile only for a service the home has, Spotted only with Spotarr.
    let offered: (HomeTile) -> Bool
    /// The tiles under Seerr: one for each Seerr list of the home, in Seerr's order, then For you.
    var seerr: [HomeTile] = []
    /// The sizes to choose from: extra large only with a Quai Home that keeps it.
    var sizes: [TileSize] = [.small, .large]
    /// What a view is called under its drawing.
    var name: (HomeTile) -> String = { $0.viewName ?? $0.title }
    /// A tile, and the size it is added at.
    let add: (HomeTile, TileSize) -> Void
    /// The tile as the Home draws it, at a size.
    @ViewBuilder let preview: (HomeTile, TileSize) -> Preview
    @Environment(\.dismiss) private var dismiss
    /// The size the tiles are drawn at, and added at.
    @State private var size = TileSize.small

    private let columns = [
        GridItem(.flexible(), spacing: Metrics.tileSpacing, alignment: .top),
        GridItem(.flexible(), spacing: Metrics.tileSpacing, alignment: .top),
    ]

    private func item(_ tile: HomeTile, alone: Bool) -> some View {
        TileGalleryItem(
            tile: tile, size: size, name: alone ? tile.title : name(tile),
            isOn: layout.isOn(tile, size: size), add: add, preview: preview
        )
    }

    /// The views of a kind the gallery offers at the size chosen: the Seerr lists and For you under
    /// Seerr, else the kind's own. A view that needs the whole width is among the large ones only, a
    /// service tile among the small ones, and a tile of posters alone is extra large.
    private func shown(of kind: HomeTile) -> [HomeTile] {
        let views = kind == .seerrLists ? seerr : layout.galleryViews(of: kind, differ: differ(kind), among: offered)
        return views.filter { $0.sizes.contains(size) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                Text("Add a tile")
                    .font(QuaiFont.largeTitle)
                    .foregroundStyle(Palette.primaryText)
                    .accessibilityAddTraits(.isHeader)
                SegmentedPicker(title: String(localized: "Size"), selection: $size, options: sizes, label: \.label)
                    .accessibilityIdentifier("tile-gallery-size")
                ForEach(HomeTile.kinds) { kind in
                    let views = shown(of: kind)
                    // A kind the home has no view of at this size (Spotted without Spotarr) isn't listed.
                    if !views.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(kind.title)
                                .font(QuaiFont.headline)
                                .foregroundStyle(Palette.primaryText)
                                .accessibilityAddTraits(.isHeader)
                            // Under Seerr, a tile is called by its list, even alone.
                            let alone = views.count == 1 && kind != .seerrLists
                            if size == .small {
                                LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                                    ForEach(views) { item($0, alone: alone) }
                                }
                            } else {
                                ForEach(views) { item($0, alone: alone) }
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, 36)
            .padding(.bottom, 20)
        }
        .scrollIndicators(.hidden)
        .safeAreaBar(edge: .bottom) {
            Button("Done") { dismiss() }
                .buttonStyle(PillButtonStyle())
                .accessibilityIdentifier("tile-gallery-done")
                .padding(.horizontal, 28)
                .padding(.vertical, 12)
        }
        .background(Palette.background.ignoresSafeArea())
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .tint(.quaiAccent)
    }
}

/// One tile of the gallery at one size: its drawing, its view's name under it, and + to add it at
/// that size, or a check once it is on the Home so.
private struct TileGalleryItem<Preview: View>: View {
    let tile: HomeTile
    let size: TileSize
    /// Its view's name, or its kind's when it is the only one offered.
    let name: String
    let isOn: Bool
    let add: (HomeTile, TileSize) -> Void
    let preview: (HomeTile, TileSize) -> Preview

    /// "Transfers, Speeds, small"; "Services, large" for a kind's name alone.
    private var spoken: String { (name == tile.title ? name : "\(tile.title), \(name)") + ", " + sizeSpoken }

    private var sizeSpoken: String {
        switch size {
        case .small: String(localized: "small")
        case .large: String(localized: "large")
        case .extraLarge: String(localized: "extra large")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            preview(tile, size)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            HStack(spacing: 8) {
                Text(name)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Button { add(tile, size) } label: {
                    Image(systemName: isOn ? "checkmark" : "plus")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(isOn ? Palette.secondaryText : Palette.onAccent)
                        .frame(width: 28, height: 28)
                        .background(isOn ? Palette.tile : Palette.accent, in: Circle())
                        // A finger finds it beyond the drawn circle.
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(isOn)
                .accessibilityLabel(isOn ? String(localized: "\(spoken), on the Home") : String(localized: "Add \(spoken)"))
                .accessibilityIdentifier("add-\(tile.rawValue)-\(size.rawValue)")
            }
            .padding(.leading, 4)
        }
    }
}
