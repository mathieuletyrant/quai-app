import SwiftUI
import Testing
import UIKit
@testable import Quai

@MainActor
struct TileMotionTests {
    @Test func aBarWaitsToBeSeenAndIsWholeAtOnceWithReduceMotion() {
        #expect(TileDrawing<EmptyView>.drawn(seen: false, reduceMotion: false) == 0)
        #expect(TileDrawing<EmptyView>.drawn(seen: true, reduceMotion: false) == 1)
        #expect(TileDrawing<EmptyView>.drawn(seen: false, reduceMotion: true) == 1)
    }

    /// In view, it is drawn without a scroll; under the fold, only once scrolled to.
    @Test func whatIsUnderTheFoldIsDrawnOnceScrolledTo() async throws {
        let drawn = Drawn()
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: TwoDrawings(drawn: drawn))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Self.until { drawn.top == 1 }
        #expect(drawn.top == 1)
        #expect(drawn.bottom == 0)
        let scroll = try #require(Self.scrollView(in: window))
        scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom), animated: false)
        try await Self.until { drawn.bottom == 1 }
        #expect(drawn.bottom == 1)
    }

    @Test func wantedShowsThePostersTheCountLeavesRoomFor() {
        #expect(WantedTile.posters(beside: 0) == 0)
        #expect(WantedTile.posters(beside: 1) == 3)
        #expect(WantedTile.posters(beside: 99) == 3)
        #expect(WantedTile.posters(beside: 100) == 1)
        #expect(WantedTile.posters(beside: 999) == 1)
        #expect(WantedTile.posters(beside: 1000) == 0)
    }

    private static func until(_ condition: () -> Bool) async throws {
        for _ in 0..<50 where !condition() {
            try await Task.sleep(for: .milliseconds(100))
        }
    }

    private static func scrollView(in view: UIView) -> UIScrollView? {
        (view as? UIScrollView) ?? view.subviews.lazy.compactMap { scrollView(in: $0) }.first
    }
}

/// How much of each drawing the page last drew.
@MainActor
private final class Drawn {
    var top = -1.0
    var bottom = -1.0
}

private struct TwoDrawings: View {
    let drawn: Drawn

    var body: some View {
        ScrollView {
            VStack(spacing: 3000) {
                TileDrawing { part in bar { drawn.top = part } }
                TileDrawing { part in bar { drawn.bottom = part } }
            }
        }
    }

    private func bar(_ record: () -> Void) -> some View {
        record()
        return Rectangle().frame(height: 20)
    }
}
