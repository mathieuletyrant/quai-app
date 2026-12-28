import Foundation

/// `quai://open/requests`: the screen a Widget opens when it's tapped, as a notification that names it does.
struct WidgetLink: Equatable {
    let screen: NotifiedScreen

    init(_ screen: NotifiedScreen) {
        self.screen = screen
    }

    init?(_ url: URL) {
        guard url.scheme == "quai", url.host() == "open",
              let screen = NotifiedScreen(rawValue: String(url.path().dropFirst())) else { return nil }
        self.screen = screen
    }

    var url: URL {
        // swiftlint:disable:next force_unwrapping - one constant URL per screen, each valid
        URL(string: "quai://open/\(screen.rawValue)")!
    }
}
