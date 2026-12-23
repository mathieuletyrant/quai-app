import ActivityKit
import Foundation

/// "Quai Demo" scheme: starts a local Live Activity to iterate on the UI without a server.
/// `QUAI_DEMO_ACTIVITY=playback` starts a playback with a long title; any other value, a download.
enum DemoActivity {
    static func startIfRequested() {
        guard let demo = ProcessInfo.processInfo.environment["QUAI_DEMO_ACTIVITY"] else { return }
        if demo == "playback" { return startPlayback() }
        let attributes = QuaiActivityAttributes(
            key: "demo|movie:tmdb:438631",
            flowId: "download",
            title: "Dune",
            color: "#FFC230",
            icon: "arrow.down",
            steps: [
                .init(id: "searching", label: "Searching", icon: "magnifyingglass"),
                .init(id: "downloading", label: "Downloading", icon: "arrow.down"),
                .init(id: "importing", label: "Importing", icon: "tray.and.arrow.down.fill"),
                .init(id: "available", label: "Ready to watch", icon: "checkmark"),
            ]
        )
        let state = QuaiActivityAttributes.ContentState(
            step: 1, tone: .active, progress: 0.42, bytesPerSecond: 8_400_000, remainingSeconds: 540
        )
        _ = try? Activity.request(attributes: attributes, content: .init(state: state, staleDate: nil))
    }

    private static func startPlayback() {
        let attributes = QuaiActivityAttributes(
            key: "demo|playback",
            flowId: "playback",
            title: "Harbor Lights of the Atlantic · S03E06",
            color: "#B57EDC",
            icon: "play.fill",
            steps: [.init(id: "playing", label: "Playing", icon: "play.fill", actions: ["playback.playPause", "playback.stop"])]
        )
        let now = Date.now.timeIntervalSince1970
        let state = QuaiActivityAttributes.ContentState(
            step: 0, tone: .active, endsAt: now + 38 * 60, startsAt: now - 4 * 60, detail: "Chrome"
        )
        _ = try? Activity.request(attributes: attributes, content: .init(state: state, staleDate: nil))
    }
}
