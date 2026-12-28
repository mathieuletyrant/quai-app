import SwiftUI
import WidgetKit

/// The Home counts, only those with something in them, as under the Home's title (GLOSSARY: Widget).
struct CountsWidgetView: View {
    let content: WidgetContent<WidgetCounts>
    let family: WidgetFamily

    private static let title = "Quai"
    private static let symbol = "checkmark.seal.fill"

    var body: some View {
        switch content {
        case .notPaired, .silent:
            WidgetNoAnswer(family: family, title: Self.title, systemImage: Self.symbol, color: Palette.ok, paired: content != .notPaired)
        case let .read(counts, offlineSince):
            read(counts.shown, offlineSince: offlineSince)
        }
    }

    @ViewBuilder private func read(_ counts: [HomeCount], offlineSince: Date?) -> some View {
        switch family {
        case .accessoryInline: inline(counts, offlineSince: offlineSince)
        case .accessoryCircular: circle(counts, offlineSince: offlineSince)
        case .accessoryRectangular: rectangle(counts, offlineSince: offlineSince)
        default: home(counts, offlineSince: offlineSince)
        }
    }

    /// iOS draws one symbol and one text there: the first count's symbol, then each in words.
    private func inline(_ counts: [HomeCount], offlineSince: Date?) -> some View {
        let text = counts.isEmpty ? String(localized: "Nothing wrong") : counts.map(\.label).joined(separator: " · ")
        return Label(text, systemImage: offlineSince == nil ? counts.first?.systemImage ?? Self.symbol : WidgetOffline.symbol)
            .widgetLabel(text, offlineSince: offlineSince)
    }

    private func circle(_ counts: [HomeCount], offlineSince: Date?) -> some View {
        LockCircle(systemImage: counts.first?.systemImage ?? Self.symbol, value: "\(counts.first?.number ?? 0)", offlineSince: offlineSince)
            .widgetLabel(counts.first?.label ?? String(localized: "Nothing wrong"), offlineSince: offlineSince)
    }

    @ViewBuilder private func rectangle(_ counts: [HomeCount], offlineSince: Date?) -> some View {
        if counts.isEmpty {
            LockRectangle(title: Self.title, systemImage: Self.symbol, offlineSince: offlineSince) { Text("Nothing wrong") }
        } else {
            VStack(spacing: 1) {
                if let offlineSince { WidgetOfflineLine(since: offlineSince) }
                HStack {
                    ForEach(counts) { count in
                        VStack(spacing: 2) {
                            Image(systemName: count.systemImage).font(.subheadline.weight(.semibold)).frame(height: 18)
                            Text(count.number, format: .number).font(.system(.title2, design: .rounded, weight: .bold)).monospacedDigit().widgetAccentable()
                        }
                        .frame(maxWidth: .infinity)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(count.label)
                    }
                }
            }
        }
    }

    @ViewBuilder private func home(_ counts: [HomeCount], offlineSince: Date?) -> some View {
        let small = family == .systemSmall
        let header = WidgetHeader(title: Self.title, systemImage: Self.symbol, color: Palette.ok, offlineSince: offlineSince, stacked: small)
        if counts.isEmpty {
            WidgetLine(text: String(localized: "Nothing wrong")) { header }
        } else {
            VStack(alignment: .leading, spacing: 0) {
                header
                Spacer(minLength: 8)
                if small {
                    VStack(alignment: .leading, spacing: 8) { ForEach(counts) { line($0) } }
                } else {
                    HStack(spacing: 8) { ForEach(counts) { button($0) } }
                }
            }
        }
    }

    private func line(_ count: HomeCount) -> some View {
        Label {
            Text(count.label).foregroundStyle(TileInk.text).monospacedDigit()
        } icon: {
            Image(systemName: count.systemImage).foregroundStyle(count.color).widgetAccentable().frame(width: 20)
        }
        .font(TileFont.nameEmphasized)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }

    private func button(_ count: HomeCount) -> some View {
        Link(destination: WidgetLink(count.screen).url) {
            VStack(alignment: .leading, spacing: 3) {
                Image(systemName: count.systemImage).font(TileFont.symbol).foregroundStyle(count.color).widgetAccentable().frame(height: 16)
                Spacer(minLength: 0)
                Text(count.number, format: .number).font(TileFont.reading).foregroundStyle(TileInk.text).monospacedDigit()
                Text(count.words).font(TileFont.caption).foregroundStyle(TileInk.muted)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetFill(Palette.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(count.label)
        .accessibilityAddTraits(.isLink)
    }
}

extension HomeCount {
    /// The screen that lists it.
    var screen: NotifiedScreen {
        switch self {
        case .toFix: .fixes
        case .requests: .requests
        case .alerts: .alerts
        }
    }

    /// Its label without the number ("1,200" too), under it: "to fix", "requests".
    var words: String {
        let digits = CharacterSet.decimalDigits.union(.whitespaces).union(.punctuationCharacters)
        return label.trimmingCharacters(in: digits)
    }
}
