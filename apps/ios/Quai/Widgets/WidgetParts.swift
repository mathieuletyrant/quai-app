import SwiftUI
import WidgetKit

// What the Widgets are built from: the Home tiles' type and colors, in the room iOS gives a Widget. Compiled in the
// app too, whose tests and screenshots show them.

/// What names a Widget wherever it is drawn: its title, symbol and color.
struct WidgetLook {
    let title: String
    let systemImage: String
    let color: Color
}

extension EnvironmentValues {
    /// When the Widget is drawn for: iOS draws an entry of its timeline ahead of its time.
    @Entry var widgetDate = Date.now
}

/// A Widget's content: `view` once the home answered, else one line that says why there is nothing.
struct WidgetAnswer<Answer, Content: View>: View {
    let content: WidgetContent<Answer>
    let family: WidgetFamily
    let look: WidgetLook
    @ViewBuilder var view: (_ answer: Answer, _ offlineSince: Date?) -> Content

    var body: some View {
        switch content {
        case .notPaired: WidgetNothing(family: family, look: look, line: String(localized: "Pair this iPhone"))
        case .silent: WidgetNothing(family: family, look: look, line: String(localized: "Offline"))
        case let .read(answer, offlineSince): view(answer, offlineSince)
        }
    }
}

/// A color behind text or a symbol. On a tinted or clear Home Screen and on the Lock Screen iOS draws every color in one
/// ink: a full one would hide what stands on it, so it is faint there.
struct WidgetFill: ViewModifier {
    let color: Color
    let shape: AnyShape
    @Environment(\.widgetRenderingMode) private var mode

    func body(content: Content) -> some View {
        content.background(mode == .fullColor ? color : color.opacity(0.2), in: shape)
    }
}

extension View {
    func widgetFill(_ color: Color, in shape: some Shape) -> some View {
        modifier(WidgetFill(color: color, shape: AnyShape(shape)))
    }

    /// A Widget's background: a tile's.
    func widgetSurface() -> some View {
        containerBackground(for: .widget) { Palette.tile }
    }
}

/// A Widget's first line, as a tile's: its symbol and name, then "· detail"; when the home doesn't answer, since when.
struct WidgetHeader<End: View>: View {
    let look: WidgetLook
    var detail: String?
    var offlineSince: Date?
    /// Under the title rather than beside it, on a small Widget.
    var stacked = false
    @ViewBuilder var end: End

    @Environment(\.widgetDate) private var now

    private var second: String? { offlineSince.map { WidgetOffline.text(since: $0, now: now) } ?? detail }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Image(systemName: look.systemImage).font(TileFont.symbol).foregroundStyle(look.color).widgetAccentable()
                Text(look.title).font(TileFont.label).foregroundStyle(TileInk.muted)
                if !stacked, let second { secondLine("· \(second)") }
                Spacer(minLength: 4)
                end
            }
            if stacked, let second { secondLine(second) }
        }
        .lineLimit(1)
    }

    private func secondLine(_ text: String) -> some View {
        Text(text)
            .font(offlineSince == nil ? TileFont.caption : TileFont.captionEmphasized)
            .foregroundStyle(offlineSince == nil ? TileInk.faint : TileInk.alert)
            .minimumScaleFactor(0.8)
    }
}

extension WidgetHeader where End == EmptyView {
    init(look: WidgetLook, detail: String? = nil, offlineSince: Date? = nil, stacked: Bool = false) {
        self.init(look: look, detail: detail, offlineSince: offlineSince, stacked: stacked) { EmptyView() }
    }
}

enum WidgetOffline {
    /// In place of a Widget's own symbol, where there is no room for the time.
    static let symbol = "wifi.slash"

    /// "Offline · 14:32"; the day once it isn't today's: "Offline · 26 Dec".
    static func text(since date: Date, now: Date) -> String {
        let time = Format.timeOrDay(date, now: now)
        return String(localized: "Offline · \(time)")
    }
}

/// "Offline · 14:32" on the Lock Screen, in place of a first line.
struct WidgetOfflineLine: View {
    let since: Date
    @Environment(\.widgetDate) private var now

    var body: some View {
        Label(WidgetOffline.text(since: since, now: now), systemImage: WidgetOffline.symbol)
            .font(.footnote.weight(.semibold))
            .widgetAccentable()
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct WidgetLabel: ViewModifier {
    let text: String
    let offlineSince: Date?
    @Environment(\.widgetDate) private var now

    func body(content: Content) -> some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: [text, offlineSince.map { WidgetOffline.text(since: $0, now: now) }].compactMap(\.self).joined(separator: ", ")))
    }
}

extension View {
    /// What VoiceOver says of a Widget, or of its one value: `text`, then that the home is offline, and since when.
    func widgetLabel(_ text: String, offlineSince: Date?) -> some View {
        modifier(WidgetLabel(text: text, offlineSince: offlineSince))
    }
}

/// A figure on a small Widget and what it counts under it.
struct WidgetFigure: View {
    let count: Int
    let caption: String
    let color: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(count, format: .number).font(TileFont.figure).foregroundStyle(count == 0 ? TileInk.faint : color).widgetAccentable()
            Text(caption).font(TileFont.caption).foregroundStyle(TileInk.muted)
        }
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A row's poster, read before the Widget is drawn (a Widget loads nothing itself); its symbol without one.
struct WidgetPoster: View {
    let image: UIImage?
    let symbol: String
    let height: CGFloat

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        Group {
            if let image {
                Image(uiImage: image).resizable().widgetAccentedRenderingMode(.fullColor).scaledToFill()
            } else {
                Image(systemName: symbol).font(TileFont.symbol).foregroundStyle(TileInk.muted)
            }
        }
        .frame(width: height * 2 / 3, height: height)
        .widgetFill(Palette.poster, in: shape)
        .clipShape(shape)
        .accessibilityHidden(true)
    }
}

/// How many rows a Widget lists.
enum WidgetRowCount {
    static let most = 5

    static func of(_ family: WidgetFamily) -> Int { family == .systemLarge ? most : 2 }
}

/// A Widget's rows, as many as asked where they fit: on a small iPhone or in a larger text, lower ones, then fewer.
struct WidgetRows<Item: Identifiable, Row: View>: View {
    let items: [Item]
    @ViewBuilder var row: (_ item: Item, _ height: CGFloat) -> Row

    var body: some View {
        ViewThatFits(in: .vertical) {
            rows(items.count, height: 42)
            rows(items.count, height: 36)
            rows(items.count, height: 32)
            rows(max(items.count - 1, 1), height: 32)
            rows(1, height: 32)
        }
    }

    private func rows(_ count: Int, height: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach(items.prefix(count)) { row($0, height) }
        }
    }
}

/// The Lock Screen's rectangle: a symbol and a line in bold, "Offline" and its time when the home is; then what is
/// under it.
struct LockRectangle<Content: View>: View {
    /// The Widget's, or what comes first in it.
    let title: String
    let systemImage: String
    var offlineSince: Date?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            if let offlineSince {
                WidgetOfflineLine(since: offlineSince)
            } else {
                Label(title, systemImage: systemImage).font(.footnote.weight(.semibold)).widgetAccentable()
            }
            content
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The Lock Screen's circle: a symbol over a short value.
struct LockCircle: View {
    let systemImage: String
    let value: String
    var offlineSince: Date?

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Image(systemName: offlineSince == nil ? systemImage : WidgetOffline.symbol).font(.footnote.weight(.semibold))
                Text(value).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit().widgetAccentable()
            }
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .padding(6)
        }
    }
}

/// A Widget with nothing to list or no answer to show: one short line, in the room of its family.
struct WidgetNothing: View {
    let family: WidgetFamily
    let look: WidgetLook
    let line: String
    var offlineSince: Date?

    var body: some View {
        switch family {
        case .accessoryInline: Label(line, systemImage: look.systemImage)
        case .accessoryCircular:
            LockCircle(systemImage: look.systemImage, value: "–", offlineSince: offlineSince)
                .widgetLabel("\(look.title), \(line)", offlineSince: offlineSince)
        case .accessoryRectangular:
            LockRectangle(title: look.title, systemImage: look.systemImage, offlineSince: offlineSince) { Text(line) }
        default:
            VStack(alignment: .leading, spacing: 0) {
                WidgetHeader(look: look, offlineSince: offlineSince, stacked: family == .systemSmall)
                Spacer(minLength: 8)
                Text(line)
                    .font(TileFont.headline)
                    .foregroundStyle(TileInk.text)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }
}
