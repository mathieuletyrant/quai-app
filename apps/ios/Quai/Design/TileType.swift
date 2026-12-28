import SwiftUI

/// The tiles' type scale: every text on a tile is set in one of these.
enum TileFont {
    /// The label's title.
    static let label = QuaiFont.eyebrow
    /// The label's symbol, and a symbol beside a reading.
    static let symbol = Font.system(.footnote, weight: .bold)
    /// The chevron of a large tile.
    static let chevron = Font.system(.footnote, weight: .semibold)
    /// What a count or a row says under it, the header's detail, a footnote.
    static let caption = QuaiFont.caption
    /// A caption that must be read first: an alert, an amount, an action.
    static let captionEmphasized = QuaiFont.caption.weight(.semibold)
    /// A small tile's count: large and rounded, in the tile's color.
    static let figure = Font.system(size: 44, weight: .bold, design: .rounded)
    /// A symbol standing in for a count (all good): the figure's size.
    static let figureSymbol = Font.system(size: 44, weight: .semibold)
    /// What a count is out of ("/8"), after it.
    static let figureTotal = Font.system(size: 22, weight: .semibold, design: .rounded)
    /// A small tile's reading that is more than a count ("813 GB"): the figure's face, smaller.
    static let reading = Font.system(size: 26, weight: .bold, design: .rounded)
    /// A large tile's one-line summary ("All 8 answer").
    static let headline = QuaiFont.headline
    /// A row's name: a tracker, a service.
    static let name = QuaiFont.subheadline
    /// A row's name that leads it: a title.
    static let nameEmphasized = QuaiFont.subheadline.weight(.semibold)
    /// A title under its poster: a row's name on a small tile, a caption's size in a large one's quarter of the width.
    static let posterTitle = nameEmphasized
    /// A row's value, at its end (a ratio), or a reading on a large tile's header line.
    static let value = Font.system(.body, weight: .bold)
    /// A note under a value (its change this week).
    static let note = Font.system(.caption2, weight: .semibold)
    /// An arrow beside a value (which way it moved).
    static let trend = Font.system(size: 10, weight: .bold)
}

/// The tiles' text colors, by role. A tile's own color (its symbol, its figure, its bar) is the
/// `Palette` color of what it is about; text is one of these.
enum TileInk {
    /// Names and values.
    static let text = Palette.primaryText
    /// Captions, the label's title, and a value that isn't live (disabled, not read).
    static let muted = Palette.secondaryText
    /// The header's detail, the chevron, a footnote, a count of zero.
    static let faint = Palette.tertiaryText
    /// Something is wrong.
    static let alert = Palette.alert
}
