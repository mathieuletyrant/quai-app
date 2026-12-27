import SwiftUI

// The Home tiles' design system: every tile in Quai/Tiles is built from these, and only these, so
// that they all line up. `scripts/lint.sh` holds the folder to it: no font, text grey or chevron
// of its own. A new need is a new entry here, named for its role, not a one-off in a tile.
//
// A tile, top to bottom:
//   TileHeader   the label (symbol in the tile's color, title in grey), "· detail" in the faint
//                grey, and on a large tile the chevron (a tap opens it); on a followed tile, its dot
//                before it.
//   content      a small tile: a TileFigure (count, "/total", caption) or a reading; a large one:
//                rows, each a name (`TileFont.name`) and a value (`TileFont.value`).
//   TileFootnote "+ 2 more", a service down: the faint grey, or the alert red.
//
// A tile moves only when something happens: it gives under the finger (`TileButtonStyle`), a value
// that changes rolls (`rolls(with:)`), a bar or a curve is drawn the first time it is seen
// (`TileDrawing`), its symbol bounces on an event (`TileHeader.bouncesOn`). Nothing loops but the dot
// of a followed tile (`FollowDot`), and with Reduce Motion nothing moves.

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

// MARK: Frames

/// A Home tile: the header, then what it's about.
struct Tile<Content: View>: View {
    /// Unframed, the top of a `SplitTile`, which draws the frame.
    var framed = true
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .padding([.horizontal, .top], Metrics.tilePadding)
            .padding(.bottom, framed ? Metrics.tilePadding : 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(framed ? Palette.tile : .clear, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
            .contentShape(Rectangle())
    }
}

/// A large tile of two buttons: an unframed tile, and under a rule a line opening something else.
struct SplitTile<Top: View, Line: View>: View {
    @ViewBuilder var top: Top
    @ViewBuilder var line: Line

    var body: some View {
        VStack(spacing: 0) {
            top
            Rectangle().fill(Palette.separator).frame(height: 1)
            line
        }
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
    }
}

extension View {
    /// The room of a `SplitTile`'s line, all of it to tap.
    func tileLine() -> some View {
        padding(.horizontal, Metrics.tilePadding)
            .padding(.top, 12)
            .padding(.bottom, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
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
            .largestTextSizeInFixedRoom()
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

// MARK: Motion

/// A tile under the finger: it gives a little, and comes back. With Reduce Motion it dims instead.
struct TileButtonStyle: ButtonStyle {
    /// One of several buttons sharing a tile (Storage over Free up space): it dims, as moving alone
    /// would tear it off the tile.
    var isPart = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        let dims = isPart || reduceMotion
        configuration.label
            .scaleEffect(configuration.isPressed && !dims ? 0.97 : 1)
            .opacity(configuration.isPressed && dims ? 0.6 : 1)
            .animation(.snappy(duration: 0.25), value: configuration.isPressed)
    }
}

/// What a bar or a curve draws itself with: 0 until it is first seen on the Home, then 1, animated,
/// once. Always 1 with Reduce Motion.
struct TileDrawing<Content: View>: View {
    @ViewBuilder var content: (_ drawn: Double) -> Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var seen = false

    var body: some View {
        content(Self.drawn(seen: seen, reduceMotion: reduceMotion))
            .animation(reduceMotion ? nil : .smooth(duration: 0.8), value: seen)
            // Seen, not appeared: the tiles under the fold appear with the first ones.
            .onScrollVisibilityChange(threshold: 0.5) { visible in
                if visible { seen = true }
            }
    }
}

extension TileDrawing {
    nonisolated static func drawn(seen: Bool, reduceMotion: Bool) -> Double { seen || reduceMotion ? 1 : 0 }
}

private struct RollingValue<Value: Equatable>: ViewModifier {
    let value: Value
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .contentTransition(reduceMotion ? .identity : .numericText())
            .animation(reduceMotion ? nil : .smooth(duration: 0.4), value: value)
    }
}

extension View {
    /// A text whose digits roll when `value`, what it says, changes.
    func rolls(with value: some Equatable) -> some View { modifier(RollingValue(value: value)) }
}

// MARK: Header

/// A tile's label: a colored symbol and a grey title.
struct TileLabel: View {
    var title: String
    var systemImage: String
    var color: Color
    /// The symbol bounces when it changes.
    var bouncesOn: [String] = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Label {
            Text(title)
        } icon: {
            Image(systemName: systemImage)
                .foregroundStyle(color)
                .symbolEffect(.bounce, value: reduceMotion ? [] : bouncesOn)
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
    /// What the symbol tells of by a bounce when it changes: the services that don't answer.
    var bouncesOn: [String] = []
    /// A followed tile (GLOSSARY: Follow): its dot at the end, beating while its reads answer.
    var follows: Bool?

    var body: some View {
        if stacked, let detail {
            VStack(alignment: .leading, spacing: 2) {
                TileLabel(title: title, systemImage: systemImage, color: color, bouncesOn: bouncesOn)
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
            TileLabel(title: title, systemImage: systemImage, color: color, bouncesOn: bouncesOn)
            if let detail {
                Text("· \(detail)")
                    .font(TileFont.caption)
                    .foregroundStyle(TileInk.faint)
                    .lineLimit(1)
            }
            if opens || follows != nil {
                Spacer(minLength: 8)
            }
            // A followed tile that opens: its dot, then the chevron, together at the end.
            if let follows {
                FollowDot(follows: follows, color: color)
            }
            if opens {
                TileChevron()
            }
        }
    }
}

/// The dot at the end of a followed tile's header (GLOSSARY: Follow): what the tile shows is read
/// again every few seconds. It beats while those reads answer, the tiles' one loop; grey and still
/// when the last didn't, still with Reduce Motion.
struct FollowDot: View {
    let follows: Bool
    let color: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if Self.beats(follows: follows, reduceMotion: reduceMotion) {
            dot(color)
                .phaseAnimator([1, 0.25]) { dot, opacity in
                    dot.opacity(opacity)
                } animation: { _ in .easeInOut(duration: 0.8) }
        } else {
            dot(follows ? color : TileInk.faint)
        }
    }

    private func dot(_ color: Color) -> some View {
        Circle().fill(color).frame(width: 7, height: 7).accessibilityHidden(true)
    }

    nonisolated static func beats(follows: Bool, reduceMotion: Bool) -> Bool { follows && !reduceMotion }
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

/// A small tile's number, large and in the tile's color, with what it's out of after it when it is
/// a share ("8/8"). It rolls when it changes.
struct TileCount: View {
    let count: Int
    var total: Int?
    let color: Color

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 1) {
            Text("\(count)")
                .font(TileFont.figure)
                .foregroundStyle(color)
                .rolls(with: count)
            if let total {
                Text("/\(total)")
                    .font(TileFont.figureTotal)
                    .foregroundStyle(TileInk.muted)
            }
        }
        .monospacedDigit()
    }
}

/// A `TileCount` and what it counts under it, in the captions' grey.
struct TileFigure: View {
    let count: Int
    var total: Int?
    let color: Color
    let caption: String
    /// The caption says something is wrong.
    var alert = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            TileCount(count: count, total: total, color: color)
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
            .oneLineUnlessLarge()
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
            .rolls(with: text)
    }
}

// MARK: Posters

/// A title on a tile of posters: its poster, its name and a line under it.
struct TilePoster: Identifiable {
    let id: String
    let title: String
    let posterUrl: String?
    /// Under its name.
    let line: String
    /// In the line's place where it doesn't fit a quarter of the tile: "2006" for "★ 7.1 · 2006".
    var short: String?
    var color = TileInk.muted
    /// What the line says aloud, when it isn't what it shows.
    var spoken: String?
}

extension SearchResult {
    /// On a tile of posters: its rating and year under its name, the year alone where both don't fit.
    var tilePoster: TilePoster { TilePoster(id: id, title: title, posterUrl: posterUrl, line: cardLine, short: shortCardLine) }
}

/// A large tile's posters, four side by side on each of its rows: one row large, two extra large
/// (GLOSSARY: Home tiles). A poster opens its title.
struct TilePosters: View {
    private let posters: [TilePoster]
    private let rows: Int
    /// A poster tapped, by its place. Nil where the tile is only drawn (the gallery).
    private let open: ((Int) -> Void)?

    /// The posters of `items`, each drawn as `poster` says; `open` is given the item whose poster was tapped.
    init<Item>(_ items: [Item], rows: Int = 1, open: ((Item) -> Void)? = nil, poster: (Item) -> TilePoster) {
        posters = items.map(poster)
        self.rows = rows
        self.open = open.map { open in
            { place in open(items[place]) }
        }
    }

    /// How many posters a row holds.
    nonisolated static let row = 4

    /// How many titles a tile holds on that many rows.
    nonisolated static func count(rows: Int) -> Int { row * max(rows, 1) }

    /// The rows of posters a tile of that size has.
    nonisolated static func rows(_ size: TileSize) -> Int { size == .extraLarge ? 2 : 1 }

    /// The posters row by row: a row only once it has one.
    nonisolated static func lines<Title>(of titles: [Title], rows: Int) -> [[Title]] {
        let shown = Array(titles.prefix(count(rows: rows)))
        return stride(from: 0, to: shown.count, by: row).map { Array(shown[$0..<min($0 + row, shown.count)]) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(Self.lines(of: Array(posters.enumerated()), rows: rows).enumerated()), id: \.offset) { _, line in
                HStack(alignment: .top, spacing: 10) {
                    ForEach(line, id: \.element.id) { cell($0.element, at: $0.offset) }
                    // Four columns, however many titles: a poster keeps its size.
                    ForEach(line.count..<Self.row, id: \.self) { _ in
                        Color.clear.frame(maxWidth: .infinity)
                    }
                }
            }
        }
    }

    @ViewBuilder private func cell(_ poster: TilePoster, at place: Int) -> some View {
        if let open {
            Button { open(place) } label: { card(poster) }
                .buttonStyle(TileButtonStyle(isPart: true))
        } else {
            card(poster)
        }
    }

    private func card(_ poster: TilePoster) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Poster(url: PosterSize.small.url(poster.posterUrl), title: poster.title, cornerRadius: 8)
            Text(poster.title)
                .font(TileFont.captionEmphasized)
                .foregroundStyle(TileInk.text)
                .lineLimit(1)
            // A quarter of the tile: the whole line when it fits, else its short form, never a year cut to "20…".
            ViewThatFits(in: .horizontal) {
                Text(poster.line)
                if let short = poster.short { Text(short) }
            }
            .font(TileFont.caption)
            .foregroundStyle(poster.color)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .largestTextSizeInFixedRoom()
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(poster.title), \(poster.spoken ?? poster.line)"))
    }
}

/// A small tile's one title: its poster, its name and its rating and year beside it.
struct TileTitle: View {
    let title: SearchResult

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Poster(url: PosterSize.small.url(title.posterUrl), title: title.title, cornerRadius: 8)
                .frame(width: 48)
            VStack(alignment: .leading, spacing: 2) {
                Text(title.title)
                    .font(TileFont.nameEmphasized)
                    .foregroundStyle(TileInk.text)
                    .lineLimit(2)
                TileCaption(text: title.cardLine)
            }
        }
    }
}

/// A large tile's header as a button of its own: it opens the tile's list, while each poster under
/// it opens its title.
struct TileHeaderButton: View {
    let header: TileHeader
    /// "Opens For you".
    let hint: String
    /// Nil where the tile is only drawn (the gallery), or opens as a whole.
    var open: (() -> Void)?

    var body: some View {
        if let open {
            Button(action: open) {
                header
                    // A finger finds it beyond the line.
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
            }
            .buttonStyle(TileButtonStyle(isPart: true))
            .padding(.vertical, -10)
            .accessibilityHint(Text(verbatim: hint))
        } else {
            header
        }
    }
}

extension View {
    /// A tile that opens as a whole reads as one element, with what it opens; one whose header and
    /// posters open apart keeps them apart.
    @ViewBuilder func readsAsOneTile(_ whole: Bool, hint: String) -> some View {
        if whole {
            accessibilityElement(children: .combine).accessibilityHint(Text(verbatim: hint))
        } else {
            self
        }
    }
}
