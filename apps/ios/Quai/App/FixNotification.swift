import UserNotifications

/// The buttons of a fix's notification: a planned deletion offers Keep and Let it go, which act on
/// the fix it names (`fix` in its payload) without opening the app.
enum FixNotification {
    /// The category Quai Home gives a planned deletion's notification (`aps.category`).
    static let plannedDeletion = "fix.plannedDeletion"

    enum Decision: String, CaseIterable, Sendable {
        case keep, letGo

        var title: String {
            switch self {
            case .keep: String(localized: "Keep")
            case .letGo: String(localized: "Let it go")
            }
        }
    }

    /// A button pressed on a fix's notification: what was decided, about which fix.
    struct Choice: Equatable, Sendable {
        let decision: Decision
        let fixId: String
    }

    /// Declared once at launch: iOS shows a notification's buttons by its category.
    static var categories: Set<UNNotificationCategory> {
        let actions = Decision.allCases.map { decision in
            UNNotificationAction(identifier: decision.rawValue, title: decision.title, options: decision == .letGo ? [.destructive] : [])
        }
        return [UNNotificationCategory(identifier: plannedDeletion, actions: actions, intentIdentifiers: [])]
    }

    /// The choice a button stands for; nil for a plain tap, or a notification that names no fix.
    static func choice(action: String, fixId: String?) -> Choice? {
        guard let decision = Decision(rawValue: action), let fixId else { return nil }
        return Choice(decision: decision, fixId: fixId)
    }

    /// Sends it to Quai Home with the app in the background. Not through: the fix stays on the To
    /// fix list, decided there instead.
    static func send(_ choice: Choice) async {
        await BackgroundCall.send { client in
            switch choice.decision {
            case .keep: _ = try await client.keepTitle(path: .init(id: choice.fixId)).noContent
            case .letGo: _ = try await client.letGoFix(path: .init(id: choice.fixId)).noContent
            }
        }
    }
}
