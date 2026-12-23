import SwiftUI

/// The tile gallery (GLOSSARY): every kind of tile with each of its views, drawn as the Home would
/// draw it now, to add to the board on screen. A tile already on the Home is marked, not added twice.
/// Views that draw the same now are one tile, under its kind's name alone.
struct TileGallery<Preview: View>: View {
    let layout: HomeLayout
    /// Whether a kind's views draw differently now.
    let differ: (HomeTile) -> Bool
    let add: (HomeTile) -> Void
    /// The tile as the Home draws it, small.
    @ViewBuilder let preview: (HomeTile) -> Preview
    @Environment(\.dismiss) private var dismiss

    private let columns = [
        GridItem(.flexible(), spacing: Metrics.tileSpacing, alignment: .top),
        GridItem(.flexible(), spacing: Metrics.tileSpacing, alignment: .top),
    ]

    private func item(_ tile: HomeTile, alone: Bool) -> some View {
        TileGalleryItem(tile: tile, name: alone ? tile.title : tile.viewName ?? tile.title, isOn: layout.isOn(tile), add: add, preview: preview)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                Text("Add a tile")
                    .font(QuaiFont.largeTitle)
                    .foregroundStyle(Palette.primaryText)
                    .accessibilityAddTraits(.isHeader)
                ForEach(HomeTile.kinds) { kind in
                    let views = layout.galleryViews(of: kind, differ: differ(kind))
                    VStack(alignment: .leading, spacing: 10) {
                        Text(kind.title)
                            .font(QuaiFont.headline)
                            .foregroundStyle(Palette.primaryText)
                            .accessibilityAddTraits(.isHeader)
                        LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                            ForEach(views.filter { !$0.isLargeOnly }) { item($0, alone: views.count == 1) }
                        }
                        // A view that needs the whole width, under the others.
                        ForEach(views.filter(\.isLargeOnly)) { item($0, alone: views.count == 1) }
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

/// One tile of the gallery: its drawing, its view's name under it, and + to add it, or a check once
/// it is on the Home.
private struct TileGalleryItem<Preview: View>: View {
    let tile: HomeTile
    /// Its view's name, or its kind's when it is the only one offered.
    let name: String
    let isOn: Bool
    let add: (HomeTile) -> Void
    let preview: (HomeTile) -> Preview

    /// "Transfers, Speeds"; "Services" for a kind's name alone.
    private var spoken: String { name == tile.title ? name : "\(tile.title), \(name)" }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            preview(tile)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            HStack(spacing: 8) {
                Text(name)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Button { add(tile) } label: {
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
                .accessibilityLabel(isOn ? "\(spoken), on the Home" : "Add \(spoken)")
                .accessibilityIdentifier("add-\(tile.rawValue)")
            }
            .padding(.leading, 4)
        }
    }
}
