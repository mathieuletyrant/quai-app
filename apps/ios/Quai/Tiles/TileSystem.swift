import SwiftUI

// The Home tiles' design system: every tile in Quai/Tiles is built from these, and only these, so
// that they all line up. SwiftLint's `tile_*` rules hold the folder to it: no font, text grey or
// chevron of its own. A new need is a new entry here, named for its role, not a one-off in a tile.
//
// A tile, top to bottom:
//   TileHeader   the label (symbol in the tile's color, title in grey), "· detail" in the faint
//                grey, and on a large tile the chevron (a tap opens it).
//   content      a small tile: a TileFigure (count, "/total", caption) or a reading; a large one:
//                rows, each a name (`TileFont.name`) and a value (`TileFont.value`).
//   TileFootnote "+ 2 more", a service down: the faint grey, or the alert red.

/// The tiles' type scale: every text on a tile is set in one of these.
enum TileFont {
    /// The label's title.
    static let label = QuaiFont.eyebrow
    /// The label's symbol, and a symbol beside a reading.
    static let symbol = Font.system(size: 13, weight: .bold)
    /// The chevron of a large tile.
    static let chevron = Font.system(size: 13, weight: .semibold)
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
    /// A row's value, at its end (a ratio), or a reading on a large tile's header line.
    static let value = Font.system(size: 17, weight: .bold)
    /// A note under a value (its change this week).
    static let note = Font.system(size: 11, weight: .semibold)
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

// MARK: Frames

/// A Home tile: the header, then what it's about.
struct Tile<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .padding(Metrics.tilePadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
    }
}

/// A square tile, half the Home's width: two of them side by side in a `TileRow`. The header at the
/// top, what it shows at the bottom, a `Spacer` between.
struct SquareTile<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .padding(Metrics.tilePadding)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .aspectRatio(1, contentMode: .fit)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
    }
}

/// Square tiles side by side, sharing the width.
struct TileRow<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        HStack(alignment: .top, spacing: Metrics.tileSpacing) { content }
    }
}

// MARK: Header

/// A tile's label: a colored symbol and a grey title.
struct TileLabel: View {
    var title: String
    var systemImage: String
    var color: Color

    var body: some View {
        Label {
            Text(title)
        } icon: {
            Image(systemName: systemImage).foregroundStyle(color)
        }
        .labelStyle(TileLabelStyle())
    }
}

private struct TileLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon.font(TileFont.symbol)
            configuration.title
        }
        .font(TileFont.label)
        .foregroundStyle(TileInk.muted)
    }
}

/// A tile's first line, the same on every tile: its label, what it shows in a word ("· ratio") in
/// the faint grey, and on a large tile the chevron saying a tap opens it.
struct TileHeader: View {
    var title: String
    var systemImage: String
    var color: Color
    var detail: String?
    var opens = false
    /// The detail under the label rather than beside it: a small tile too narrow for both on a line.
    var stacked = false

    var body: some View {
        if stacked, let detail {
            VStack(alignment: .leading, spacing: 2) {
                TileLabel(title: title, systemImage: systemImage, color: color)
                Text(detail)
                    .font(TileFont.caption)
                    .foregroundStyle(TileInk.faint)
                    .lineLimit(1)
            }
        } else {
            line
        }
    }

    private var line: some View {
        HStack(spacing: 6) {
            TileLabel(title: title, systemImage: systemImage, color: color)
            if let detail {
                Text("· \(detail)")
                    .font(TileFont.caption)
                    .foregroundStyle(TileInk.faint)
                    .lineLimit(1)
            }
            if opens {
                Spacer(minLength: 8)
                TileChevron()
            }
        }
    }
}

/// The chevron at the end of a large tile's first line: a tap opens it.
struct TileChevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(TileFont.chevron)
            .foregroundStyle(TileInk.faint)
    }
}

// MARK: Content

/// A small tile's count, large, with what it's out of after it when it is a share ("8/8"), and
/// what it counts under it: the number in the tile's color, the rest in the captions' grey.
struct TileFigure: View {
    let count: Int
    var total: Int?
    let color: Color
    let caption: String
    /// The caption says something is wrong.
    var alert = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 1) {
                Text("\(count)")
                    .font(TileFont.figure)
                    .foregroundStyle(color)
                if let total {
                    Text("/\(total)")
                        .font(TileFont.figureTotal)
                        .foregroundStyle(TileInk.muted)
                }
            }
            .monospacedDigit()
            TileCaption(text: caption, alert: alert)
        }
    }
}

/// What a figure, a reading or a title says under it: the captions' grey, or the alert red.
struct TileCaption: View {
    let text: String
    var alert = false

    var body: some View {
        Text(text)
            .font(alert ? TileFont.captionEmphasized : TileFont.caption)
            .foregroundStyle(alert ? TileInk.alert : TileInk.muted)
            .lineLimit(1)
    }
}

/// A tile's last line, under what it shows: "+ 2 more", in the faint grey; a color of its own
/// when it says something (a service down).
struct TileFootnote: View {
    let text: String
    var color = TileInk.faint

    var body: some View {
        Text(text)
            .font(TileFont.caption)
            .foregroundStyle(color)
            .lineLimit(1)
    }
}
