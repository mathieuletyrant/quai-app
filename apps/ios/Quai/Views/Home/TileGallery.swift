import SwiftUI

/// The tile gallery (GLOSSARY): every kind of tile with each of its views, drawn as the Home would
/// draw it now, small or large as chosen at its top, to add to the board on screen as it is drawn.
/// The size a tile has on the Home is marked; its other one gives it that size. Views that draw the
/// same now are one tile, under its kind's name alone.
struct TileGallery<Preview: View>: View {
    let layout: HomeLayout
    /// Whether a kind's views draw differently now.
    let differ: (HomeTile) -> Bool
    /// Whether a view is offered at all: a service tile only for a service the home has, Spotted only with Spotarr.
    let offered: (HomeTile) -> Bool
    /// A tile, and whether it is added small.
    let add: (HomeTile, Bool) -> Void
    /// The tile as the Home draws it, small or large.
    @ViewBuilder let preview: (HomeTile, Bool) -> Preview
    @Environment(\.dismiss) private var dismiss
    /// The size the tiles are drawn at, and added at.
    @State private var small = true

    private let columns = [
        GridItem(.flexible(), spacing: Metrics.tileSpacing, alignment: .top),
        GridItem(.flexible(), spacing: Metrics.tileSpacing, alignment: .top),
    ]

    private func item(_ tile: HomeTile, alone: Bool) -> some View {
        TileGalleryItem(
            tile: tile, small: small, name: alone ? tile.title : tile.viewName ?? tile.title,
            isOn: layout.isOn(tile, small: small), add: add, preview: preview
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                Text("Add a tile")
                    .font(QuaiFont.largeTitle)
                    .foregroundStyle(Palette.primaryText)
                    .accessibilityAddTraits(.isHeader)
                SegmentedPicker(title: String(localized: "Size"), selection: $small, options: [true, false]) { $0 ? String(localized: "Small") : String(localized: "Large") }
                    .accessibilityIdentifier("tile-gallery-size")
                ForEach(HomeTile.kinds) { kind in
                    let views = layout.galleryViews(of: kind, differ: differ(kind), among: offered)
                    // A kind the home has no view of (Spotted without Spotarr) isn't listed.
                    if !views.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(kind.title)
                                .font(QuaiFont.headline)
                                .foregroundStyle(Palette.primaryText)
                                .accessibilityAddTraits(.isHeader)
                            if small {
                                // A view that needs the whole width is among the large ones only.
                                LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                                    ForEach(views.filter { !$0.isLargeOnly }) { item($0, alone: views.count == 1) }
                                }
                            } else {
                                // A service tile is a square alone: among the small ones only.
                                ForEach(views.filter { !$0.isSmallOnly }) { item($0, alone: views.count == 1) }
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
    let small: Bool
    /// Its view's name, or its kind's when it is the only one offered.
    let name: String
    let isOn: Bool
    let add: (HomeTile, Bool) -> Void
    let preview: (HomeTile, Bool) -> Preview

    /// "Transfers, Speeds, small"; "Services, large" for a kind's name alone.
    private var spoken: String { (name == tile.title ? name : "\(tile.title), \(name)") + ", " + (small ? String(localized: "small") : String(localized: "large")) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            preview(tile, small)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            HStack(spacing: 8) {
                Text(name)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Button { add(tile, small) } label: {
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
                .accessibilityIdentifier("add-\(tile.rawValue)-\(small ? "small" : "large")")
            }
            .padding(.leading, 4)
        }
    }
}
