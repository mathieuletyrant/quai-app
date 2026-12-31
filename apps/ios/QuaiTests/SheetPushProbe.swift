import SwiftUI
import Testing
import UIKit
@testable import Quai

/// Temporary: measures how a page pushed in a sheet lands, for each way its root can treat the bar.
@MainActor
struct SheetPushProbe {
    @Test(arguments: ProbeRoot.allCases) func measure(root: ProbeRoot) async throws {
        let state = ProbeState()
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ProbeSheet(root: root, state: state))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .seconds(2))
        let sheet = try #require(window.rootViewController?.presentedViewController)
        let stack = try #require(Self.find(in: sheet))
        var lines = [Self.line(stack, 0)]
        state.pushed = true
        let start = Date.now
        while Date.now.timeIntervalSince(start) < 1.6 {
            try await Task.sleep(for: .milliseconds(16))
            let line = Self.line(stack, 0)
            if line != lines.last { lines.append(line) }
        }
        let report = "\(root)\n" + lines.joined(separator: "\n")
        if let directory = ProcessInfo.processInfo.environment["QUAI_SCREENSHOTS_DIR"] {
            try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
            try report.write(toFile: "\(directory)/probe-\(root).txt", atomically: true, encoding: .utf8)
        }
        print("PROBE \(report)")
    }

    private static func line(_ stack: UINavigationController, _: Int) -> String {
        let bar = stack.navigationBar
        let shown = bar.layer.presentation()?.frame.minY ?? -1
        let top = stack.topViewController?.view
        return "count=\(stack.viewControllers.count) hidden=\(stack.isNavigationBarHidden) barY=\(bar.frame.minY) shownY=\(shown) "
            + "barH=\(bar.frame.height) safeTop=\(top?.safeAreaInsets.top ?? -1) stackSafe=\(stack.view.safeAreaInsets.top) stackY=\(stack.view.frame.minY)"
    }

    private static func find(in controller: UIViewController) -> UINavigationController? {
        (controller as? UINavigationController) ?? controller.children.lazy.compactMap { find(in: $0) }.first
    }
}

enum ProbeRoot: String, CaseIterable {
    case hidden, bare, sheetBar, visible
}

@MainActor @Observable
private final class ProbeState {
    var pushed = false
}

private struct ProbeSheet: View {
    let root: ProbeRoot
    @Bindable var state: ProbeState
    @State private var shows = true

    var body: some View {
        Color.clear.sheet(isPresented: $shows) {
            NavigationStack {
                page.navigationDestination(isPresented: $state.pushed) {
                    ScrollView { Text("Pushed") }.titleSheetBar {}
                }
            }
        }
    }

    @ViewBuilder private var page: some View {
        let content = ScrollView { Text("Title") }
        switch root {
        case .hidden: content.toolbar(.hidden, for: .navigationBar)
        case .bare: content
        case .sheetBar: content.titleSheetBar {}
        case .visible: content.titleSheetBar {}.toolbar(.visible, for: .navigationBar)
        }
    }
}
