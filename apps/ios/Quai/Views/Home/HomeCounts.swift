import SwiftUI

/// One of the Home counts: what needs you, by kind, with how many.
enum HomeCount: Hashable, Identifiable {
    case toFix(Int)
    case requests(Int)
    case alerts(Int)

    /// Its kind: the same button as its number changes.
    var id: String {
        switch self {
        case .toFix: "toFix"
        case .requests: "requests"
        case .alerts: "alerts"
        }
    }

    /// The counts with something in them, in this order: to fix, requests, alerts.
    static func of(fixes: Int, requests: Int, alerts: Int) -> [HomeCount] {
        [.toFix(fixes), .requests(requests), .alerts(alerts)].filter { $0.number > 0 }
    }

    /// How many.
    var number: Int {
        switch self {
        case let .toFix(number), let .requests(number), let .alerts(number): number
        }
    }

    /// "2 to fix", "1 request", "3 alerts".
    var label: String {
        switch self {
        case let .toFix(count): String(localized: "\(count) to fix")
        case let .requests(count): String(localized: "\(count) requests")
        case let .alerts(count): String(localized: "\(count) alerts")
        }
    }

    var systemImage: String {
        switch self {
        case .toFix: "wrench.adjustable.fill"
        case .requests: "person.fill.questionmark"
        case .alerts: "bell.fill"
        }
    }

    var color: Color {
        switch self {
        case .toFix: Palette.toFix
        case .requests: Palette.requests
        case .alerts: Palette.alert
        }
    }
}

/// Under the Home's title, only when something needs you: a glass button per count, opening the
/// screen that lists it. All three on one line: at their full size when they fit, tighter when they
/// don't (three counts on a narrow iPhone, a count in two digits), and stacked only as a last resort
/// (large text).
struct HomeCountsRow: View {
    let counts: [HomeCount]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { buttons(.subheadline, symbolHeight: 15) }
            HStack(spacing: 6) { buttons(.footnote, symbolHeight: 13) }.controlSize(.small)
            VStack(alignment: .leading, spacing: 8) { buttons(.subheadline, symbolHeight: 15) }
        }
        .padding(.horizontal, 4)
    }

    private func buttons(_ style: Font.TextStyle, symbolHeight: CGFloat) -> some View {
        ForEach(counts) { count in
            NavigationLink {
                destination(count)
            } label: {
                Label {
                    Text(count.label)
                        .foregroundStyle(Palette.primaryText)
                } icon: {
                    Image(systemName: count.systemImage)
                        .foregroundStyle(count.color)
                        // The text's line alone sets the height: a symbol taller than another (the wrench)
                        // would make its button taller too.
                        .frame(height: symbolHeight)
                }
                .font(.system(style, weight: .semibold))
                .monospacedDigit()
                .lineLimit(1)
            }
            .buttonStyle(.glass)
            .fixedSize()
        }
    }

    @ViewBuilder private func destination(_ count: HomeCount) -> some View {
        switch count {
        case .toFix: FixesView()
        case .requests: RequestsView()
        case .alerts: AlertsView()
        }
    }
}
