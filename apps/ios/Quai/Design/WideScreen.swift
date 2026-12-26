import SwiftUI

/// The Home's tiles, one under the other; side by side in two columns where the page is wide enough
/// for two (iPhone Duo open, any iPhone on its side): the first on the left, the next on the right,
/// and so on down, so they read in the iPhone's order. A column holds a tile at the size an iPhone
/// held upright gives it. A `Layout` rather than two stacks: opening or closing the iPhone moves the
/// tiles, and a sheet one of them shows stays.
struct TileColumns: Layout {
    /// Under it, a column would be narrower than the Home of the smallest iPhone.
    private static let narrowestColumn: CGFloat = 300

    static func count(in width: CGFloat) -> Int {
        width >= 2 * narrowestColumn + Metrics.tileSpacing ? 2 : 1
    }

    static func columnWidth(in width: CGFloat) -> CGFloat {
        let count = CGFloat(count(in: width))
        return max(0, (width - (count - 1) * Metrics.tileSpacing) / count)
    }

    /// Where each tile goes, from its height at the column's width, and the height they take.
    static func place(heights: [CGFloat], in width: CGFloat) -> (origins: [CGPoint], height: CGFloat) {
        let count = count(in: width)
        var bottoms = [CGFloat](repeating: 0, count: count)
        var origins: [CGPoint] = []
        for (index, height) in heights.enumerated() {
            let column = index % count
            let top = bottoms[column] == 0 ? 0 : bottoms[column] + Metrics.tileSpacing
            origins.append(CGPoint(x: CGFloat(column) * (columnWidth(in: width) + Metrics.tileSpacing), y: top))
            bottoms[column] = top + height
        }
        return (origins, bottoms.max() ?? 0)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil }
            ?? subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        return CGSize(width: width, height: Self.place(heights: heights(of: subviews, in: width), in: width).height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let origins = Self.place(heights: heights(of: subviews, in: bounds.width), in: bounds.width).origins
        let column = ProposedViewSize(width: Self.columnWidth(in: bounds.width), height: nil)
        for (subview, origin) in zip(subviews, origins) {
            subview.place(at: CGPoint(x: bounds.minX + origin.x, y: bounds.minY + origin.y), proposal: column)
        }
    }

    private func heights(of subviews: Subviews, in width: CGFloat) -> [CGFloat] {
        let column = ProposedViewSize(width: Self.columnWidth(in: width), height: nil)
        return subviews.map { $0.sizeThatFits(column).height }
    }
}

/// The columns of a page of titles, as many as its width holds.
enum TitleColumns {
    /// Posters: three on an iPhone held upright, more on a wider page.
    static let posters = [GridItem(.adaptive(minimum: 100), spacing: 10, alignment: .top)]
    /// Small posters: four on an iPhone held upright, more on a wider page. The minimum is the one that
    /// gives four both on the narrowest (iPhone Duo closed, the A to Z index beside them: 325 pt) and on
    /// the widest (a Pro Max: 408 pt).
    static let smallPosters = [GridItem(.adaptive(minimum: 75.25), spacing: smallPosterSpacing, alignment: .top)]
    /// Between two small posters, across and down.
    static let smallPosterSpacing: CGFloat = 8
    /// Cards: one on an iPhone held upright, two on a wider page.
    static let cards = [GridItem(.adaptive(minimum: 300), spacing: Metrics.tileSpacing, alignment: .top)]
}

/// How a title's page lays itself out in its room: one column on an iPhone held upright; two on a wide
/// screen (iPhone Duo open, an iPhone on its side), what the title is on the left, the rest on the right.
struct TitlePageColumns: Equatable {
    /// The left column, on a wide page.
    static let side: CGFloat = 220
    /// Between the two.
    static let gap: CGFloat = 24
    /// Under it, the right column would be narrower than the page of the smallest iPhone.
    private static let narrowestDetails: CGFloat = 288

    let wide: Bool
    let posterWidth: CGFloat

    init(in room: CGSize) {
        wide = room.width - 2 * Metrics.gutter >= Self.side + Self.gap + Self.narrowestDetails
        // On its side an iPhone is low: the poster leaves room for the title and its button under it.
        posterWidth = wide ? min(Self.side, (room.height * 0.36).rounded()) : 104
    }

    /// How far down the left column goes to stay in view while the page scrolls: from its top in the
    /// scroll view (`top`, negative once scrolled), never before its own end was seen.
    static func pinned(top: CGFloat, height: CGFloat, room: CGFloat) -> CGFloat {
        max(0, -top - max(0, height - room))
    }
}

/// A title's page: its poster, name, facts and where it stands, `actions` (its buttons and their
/// news), then `details`. The same views in one column or two, so opening or closing the iPhone keeps
/// what was unfolded.
struct TitlePage<Actions: View, Details: View>: View {
    /// Its public address, as the service gives it.
    let poster: String?
    let title: String
    let facts: String
    var genres: String?
    let status: (text: String, color: Color)
    /// Icons beside `close`.
    var shortcuts: [TitleShortcut] = []
    /// Closes the page from its own button; nil where the navigation bar has one.
    let close: (() -> Void)?
    @ViewBuilder let actions: Actions
    @ViewBuilder let details: Details
    @State private var columns = TitlePageColumns(in: .zero)

    var body: some View {
        let layout = columns.wide
            ? AnyLayout(HStackLayout(alignment: .top, spacing: TitlePageColumns.gap))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !columns.wide { closeRow }
                layout {
                    VStack(alignment: .leading, spacing: 16) {
                        heading
                        actions
                    }
                    .frame(width: columns.wide ? TitlePageColumns.side : nil)
                    .visualEffect { [wide = columns.wide] content, geometry in
                        content.offset(y: wide ? TitlePageColumns.pinned(
                            top: geometry.frame(in: .scrollView).minY - Metrics.gutter,
                            height: geometry.size.height + 2 * Metrics.gutter,
                            room: geometry.bounds(of: .scrollView)?.height ?? 0
                        ) : 0)
                    }
                    VStack(alignment: .leading, spacing: 16) {
                        if columns.wide { closeRow }
                        details
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .onGeometryChange(for: TitlePageColumns.self) { TitlePageColumns(in: $0.size) } action: { columns = $0 }
    }

    @ViewBuilder private var closeRow: some View {
        if let close {
            HStack(spacing: 10) {
                Spacer()
                ForEach(shortcuts) { shortcut in
                    GlassIconButton(
                        systemImage: shortcut.systemImage, label: shortcut.label, opening: shortcut.opening, action: shortcut.open
                    )
                    .accessibilityIdentifier(shortcut.id)
                }
                GlassIconButton(systemImage: "xmark", label: String(localized: "Close"), action: close)
            }
        }
    }

    private var heading: some View {
        let layout = columns.wide
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
            : AnyLayout(HStackLayout(alignment: .bottom, spacing: 16))
        return layout {
            // Held upright, the Library's own size: it is already there when the page opens.
            Poster(url: (columns.wide ? PosterSize.page : .grid).url(poster), title: title, cornerRadius: 14)
                .frame(width: columns.posterWidth)
            VStack(alignment: .leading, spacing: 6) {
                Text(title)
                    .font(QuaiFont.title)
                    .tracking(-0.3)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(3)
                Text(facts)
                    .scaledFont(14)
                    .foregroundStyle(Palette.secondaryText)
                if let genres {
                    Text(genres)
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                        .oneLineUnlessLarge()
                }
                Text(status.text)
                    .font(QuaiFont.eyebrow)
                    .foregroundStyle(status.color)
            }
            .padding(.bottom, 4)
        }
    }
}

/// A title's sheet half up, on an iPhone held upright. On a wide screen, or a low one (an iPhone on
/// its side), half would show only the poster: the page opens whole.
struct HalfPage: CustomPresentationDetent {
    static func height(in context: Context) -> CGFloat? {
        height(of: context.maxDetentValue, horizontal: context.horizontalSizeClass, vertical: context.verticalSizeClass)
    }

    /// The whole height, not nil: where it is the only size left, iOS gives a nil one no height.
    static func height(of room: CGFloat, horizontal: UserInterfaceSizeClass?, vertical: UserInterfaceSizeClass?) -> CGFloat {
        horizontal == .regular || vertical == .compact ? room : room / 2
    }
}

extension View {
    /// A title's page in a sheet, half up then whole, and as wide as a wide screen lets it.
    func titleSheetSize() -> some View {
        presentationDetents([.custom(HalfPage.self), .large])
            .presentationDragIndicator(.visible)
            .presentationSizing(.page)
    }
}
