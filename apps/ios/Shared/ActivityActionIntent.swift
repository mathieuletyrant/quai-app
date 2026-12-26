import ActivityKit
import AppIntents
import Foundation

/// The buttons a Live Activity step can offer. Raw values match `ActionType` in packages/api.
enum ActivityAction: String, CaseIterable {
    case playPause = "playback.playPause"
    case stop = "playback.stop"
    case approve = "request.approve"
    case decline = "request.decline"

    func symbol(paused: Bool) -> String {
        switch self {
        case .playPause: paused ? "play.fill" : "pause.fill"
        case .stop: "stop.fill"
        case .approve: "checkmark"
        case .decline: "xmark"
        }
    }

    var label: String {
        switch self {
        case .playPause: String(localized: "Play or pause")
        case .stop: String(localized: "Stop")
        case .approve: String(localized: "Approve")
        case .decline: String(localized: "Decline")
        }
    }
}

/// A button tapped on a Live Activity. iOS runs it in the app's process (waking it in the
/// background if needed), which forwards it to the Quai server; the widget only declares it.
struct ActivityActionIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Control a Quai activity"
    static let isDiscoverable = false

    @Parameter(title: "Activity") var key: String
    @Parameter(title: "Action") var action: String

    init() {}

    init(key: String, action: ActivityAction) {
        self.key = key
        self.action = action.rawValue
    }

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
            if let action = ActivityAction(rawValue: action) {
                try await RemoteControl.perform(key: key, action: action)
            }
        #endif
        return .result()
    }
}
