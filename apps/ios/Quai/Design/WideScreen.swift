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
    /// Cards: one on an iPhone held upright, two on a wider page.
    static let cards = [GridItem(.adaptive(minimum: 300), spacing: Metrics.tileSpacing, alignment: .top)]
}
