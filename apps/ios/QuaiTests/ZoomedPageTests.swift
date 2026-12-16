import SwiftUI
import Testing
import UIKit
@testable import Quai

@MainActor
struct ZoomedPageTests {
    /// The zoom's swipe down would close the page where a pull refreshes it; the swipe back stays.
    @Test func aPullDoesntCloseTheZoomedPageTheSwipeBackStillDoes() async throws {
        let pages = ZoomedPages()
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: TileAndPage(pages: pages))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(500))
        // Opened twice: the second push is a new page, with gestures of its own.
        for _ in 0..<2 {
            pages.path = [1]
            try await Task.sleep(for: .seconds(1))
            let gestures = Self.zoomGestures(in: window)
            #expect(gestures["SwipeDown"] == false, "on, or renamed by UIKit (PullKeeper finds it by name)")
            #expect(gestures["LeadingEdgePan"] == true)
            pages.path = []
            try await Task.sleep(for: .seconds(1))
        }
    }

    /// The zoom's gestures by the end of their name, each with whether it is on.
    private static func zoomGestures(in view: UIView) -> [String: Bool] {
        let prefix = "com.apple.UIKit.ZoomInteractiveDismiss"
        let own = (view.gestureRecognizers ?? []).compactMap { gesture in
            gesture.name.flatMap { $0.hasPrefix(prefix) ? (String($0.dropFirst(prefix.count)), gesture.isEnabled) : nil }
        }
        return view.subviews.reduce(into: Dictionary(own) { first, _ in first }) { all, subview in
            all.merge(zoomGestures(in: subview)) { first, _ in first }
        }
    }
}

@MainActor
@Observable
private final class ZoomedPages {
    var path: [Int] = []
}

private struct TileAndPage: View {
    @Bindable var pages: ZoomedPages
    @Namespace private var zoom

    var body: some View {
        NavigationStack(path: $pages.path) {
            Text("Tile")
                .matchedTransitionSource(id: 1, in: zoom)
                .navigationDestination(for: Int.self) { _ in
                    ScrollView { Text("Page") }
                        .refreshable {}
                        .zooms(from: 1, in: zoom)
                }
        }
    }
}
