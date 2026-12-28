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

    /// The screen that lists it.
    var screen: NotifiedScreen {
        switch self {
        case .toFix: .fixes
        case .requests: .requests
        case .alerts: .alerts
        }
    }
}
