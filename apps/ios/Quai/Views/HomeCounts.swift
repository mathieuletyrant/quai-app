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
        case let .toFix(count): "\(count) to fix"
        case let .requests(count): count == 1 ? "1 request" : "\(count) requests"
        case let .alerts(count): count == 1 ? "1 alert" : "\(count) alerts"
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
/// screen that lists it. When they don't fit on one line (large text), they stack.
struct HomeCountsRow: View {
    let counts: [HomeCount]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { buttons }
            VStack(alignment: .leading, spacing: 8) { buttons }
        }
        .padding(.horizontal, 4)
    }

    private var buttons: some View {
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
                }
                .font(.system(size: 15, weight: .semibold))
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
