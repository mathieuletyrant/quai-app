import SwiftUI

/// Quai's type scale (the mockups': SF at fixed sizes, tabular digits where numbers move).
/// The app's type scale, on iOS's text styles: it follows the iPhone's text size (`TextSize.swift`).
enum QuaiFont {
    static let largeTitle = Font.system(.largeTitle, weight: .bold)
    static let title = Font.system(.title, weight: .bold)
    /// The date above a large title, a section's header, a tile's label.
    static let eyebrow = Font.system(.footnote, weight: .semibold)
    static let headline = Font.system(.body, weight: .semibold)
    static let value = Font.system(.title, weight: .bold)
    static let body = Font.system(.callout)
    static let bodyEmphasized = Font.system(.callout, weight: .semibold)
    static let subheadline = Font.system(.subheadline)
    static let caption = Font.system(.footnote)
    /// A service's name over a title, in small capitals.
    static let tag = Font.system(.caption2, weight: .bold)
}

enum Metrics {
    static let gutter: CGFloat = 16
    static let tileRadius: CGFloat = 26
    /// Inside a tile, all around (`Quai/Tiles/TileSystem.swift`).
    static let tilePadding: CGFloat = 16
    static let cardRadius: CGFloat = 22
    static let tileSpacing: CGFloat = 12
    /// Over and under a board of the Home, inside its scroll: what a tile's corner buttons reach past it.
    static let boardMargin: CGFloat = 14
    /// Room under the scroll content for the floating tab bar.
    static let tabBarClearance: CGFloat = 24

    /// Room over a page's header, under what iOS keeps for itself at the top (`safeArea`). Where it
    /// keeps nothing, the clock being on the side (iPhone Duo, an iPhone on its side), the header
    /// still stays clear of the screen's edge and its round corners. A sheet has its own edge.
    static func headerClearance(safeArea: CGFloat, inSheet: Bool) -> CGFloat {
        inSheet ? 8 : max(8, 28 - safeArea)
    }
}
