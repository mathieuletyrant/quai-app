import SwiftUI
import Testing
import UIKit
@testable import Quai

@MainActor
struct ScreenTests {
    /// A pushed page keeps the system's navigation bar: its back button, and the swipe back from
    /// the edge and from anywhere on the page, which UIKit turns off while the bar is hidden.
    /// A tab's root has none.
    @Test func aPushedPageKeepsTheNavigationBarATabsRootHidesIt() async throws {
        let pages = Pages()
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: RootAndPushed(pages: pages))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let stack = try await Self.stack(in: window)
        #expect(stack.isNavigationBarHidden)
        pages.path.append(1)
        try await Task.sleep(for: .seconds(1))
        #expect(stack.viewControllers.count == 2)
        #expect(!stack.isNavigationBarHidden)
    }

    /// A page of swipeable rows (For you) lays them in a List, the only place `swipeActions` work, and
    /// keeps a pushed page's bar all the same.
    @Test func swipeableRowsAreAListsAndKeepThePushedPagesBar() async throws {
        let pages = Pages()
        pages.swipeable = true
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: RootAndPushed(pages: pages))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let stack = try await Self.stack(in: window)
        #expect(Self.scrollViews(in: stack.view).allSatisfy { !($0 is UICollectionView) })
        pages.path.append(1)
        try await Task.sleep(for: .seconds(1))
        #expect(!stack.isNavigationBarHidden)
        let pushed = try #require(stack.topViewController?.view)
        #expect(Self.scrollViews(in: pushed).contains { $0 is UICollectionView })
    }

    @Test func historyOpensOverTransfersAndBackReturnsToTheQueue() async throws {
        let connection = Connection()
        let sab = ServiceState(service: .sabnzbd, answers: true)
        connection.jobHistory = .init(clients: [])
        connection.torrents = .init(torrents: [], unavailable: [])
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let screen = NavigationStack { TransfersView(client: sab, opensHistory: true) }
            .environment(connection).environment(\.scenePhase, .inactive)
        window.rootViewController = UIHostingController(rootView: screen)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let stack = try await Self.stack(in: window)
        try await Task.sleep(for: .seconds(1))
        #expect(stack.viewControllers.count == 2)
        #expect(!stack.isNavigationBarHidden)
        stack.popViewController(animated: false)
        try await Task.sleep(for: .milliseconds(300))
        let queue = try #require(stack.topViewController?.view)
        #expect(stack.viewControllers.count == 1)
        #expect(Self.scrollViews(in: queue).contains { $0 is UICollectionView })
    }

    /// A sheet's own stack (Storage's All marks) has nothing to go back to: no bar there either.
    @Test func aSheetsRootHidesTheNavigationBar() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: SheetOverRoot())
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        var sheet: UINavigationController?
        for _ in 0..<30 where sheet == nil {
            try await Task.sleep(for: .milliseconds(100))
            sheet = window.rootViewController?.presentedViewController.flatMap { Self.find(in: $0) }
        }
        let stack = try #require(sheet, "no sheet")
        #expect(stack.isNavigationBarHidden)
    }

    /// A sheet given `sheetBar` keeps the system's bar there: its title, and the close button beside it.
    @Test func aSheetBarShowsTheSystemsBarWithItsTitleAndClose() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: SheetWithBar())
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        var sheet: UINavigationController?
        for _ in 0..<30 where sheet == nil {
            try await Task.sleep(for: .milliseconds(100))
            sheet = window.rootViewController?.presentedViewController.flatMap { Self.find(in: $0) }
        }
        let stack = try #require(sheet, "no sheet")
        #expect(!stack.isNavigationBarHidden)
        let item = try #require(stack.topViewController?.navigationItem)
        #expect(item.title == "Free up space")
        #expect(!Self.items(item.trailingItemGroups, item.rightBarButtonItems).isEmpty, "\(Self.classes(in: stack.navigationBar))")
    }

    /// A page pushed in a title's sheet slides in at its place. Pushed over a root without a bar, it slid in too
    /// high: iOS gives the bar the sheet's top margin only once the page is in, and the whole page then dropped.
    @Test func aPagePushedInATitlesSheetDoesntDropOnceItIsIn() async throws {
        let pages = Pages()
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: TitleSheetAndPushed(pages: pages))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        var sheet: UINavigationController?
        for _ in 0..<30 where sheet == nil {
            try await Task.sleep(for: .milliseconds(100))
            sheet = window.rootViewController?.presentedViewController.flatMap { Self.find(in: $0) }
        }
        let stack = try #require(sheet, "no sheet")
        try await Task.sleep(for: .seconds(1))
        pages.path.append(1)
        var tops: [CGFloat] = []
        for _ in 0..<75 {
            try await Task.sleep(for: .milliseconds(20))
            guard stack.viewControllers.count == 2 else { continue }
            tops.append(stack.navigationBar.convert(CGPoint.zero, to: stack.view).y)
        }
        let settled = try #require(tops.last, "nothing pushed")
        #expect(tops.allSatisfy { abs($0 - settled) < 1 }, "the bar's top while the page slid in: \(tops)")
    }

    /// Free up space closes on a swipe down from anywhere: no pull to refresh to take the swipe,
    /// its refresh button in the bar instead.
    @Test func freeUpSpaceRefreshesFromItsBarNotOnAPull() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: FreeUpSpaceOverRoot().environment(Connection()))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        var sheet: UINavigationController?
        for _ in 0..<30 where sheet == nil {
            try await Task.sleep(for: .milliseconds(100))
            sheet = window.rootViewController?.presentedViewController.flatMap { Self.find(in: $0) }
        }
        let stack = try #require(sheet, "no sheet")
        try await Task.sleep(for: .milliseconds(500))
        let item = try #require(stack.topViewController?.navigationItem)
        #expect(!Self.items(item.leadingItemGroups, item.leftBarButtonItems).isEmpty, "\(Self.classes(in: stack.navigationBar))")
        let scrolls = Self.scrollViews(in: stack.view)
        #expect(!scrolls.isEmpty)
        #expect(scrolls.allSatisfy { $0.refreshControl == nil })
    }

    /// A side of the bar's items: SwiftUI puts a toolbar's in item groups, not in the bar button items.
    private static func items(_ groups: [UIBarButtonItemGroup], _ items: [UIBarButtonItem]?) -> [UIBarButtonItem] {
        groups.flatMap(\.barButtonItems) + (items ?? [])
    }

    /// The views in a bar, by class: what a failure shows of how SwiftUI drew it.
    private static func classes(in view: UIView) -> [String] {
        [String(describing: type(of: view))] + view.subviews.flatMap { classes(in: $0) }
    }

    private static func scrollViews(in view: UIView) -> [UIScrollView] {
        ((view as? UIScrollView).map { [$0] } ?? []) + view.subviews.flatMap { scrollViews(in: $0) }
    }

    private static func stack(in window: UIWindow) async throws -> UINavigationController {
        for _ in 0..<20 {
            if let root = window.rootViewController, let stack = find(in: root) { return stack }
            try await Task.sleep(for: .milliseconds(100))
        }
        return try #require(nil as UINavigationController?, "no navigation stack")
    }

    private static func find(in controller: UIViewController) -> UINavigationController? {
        (controller as? UINavigationController) ?? controller.children.lazy.compactMap { find(in: $0) }.first
    }
}

@MainActor @Observable
private final class Pages {
    var path: [Int] = []
    /// The pages pushed have swipeable rows.
    var swipeable = false
}

/// A sheet with a stack of its own, shown over a page.
private struct SheetOverRoot: View {
    @State private var shows = true

    var body: some View {
        Color.clear.sheet(isPresented: $shows) {
            NavigationStack { Screen(isSheetRoot: true) { Text("Sheet") } content: { EmptyView() } }
        }
    }
}

/// A title's sheet, shown over a page, and the page pushed in it.
private struct TitleSheetAndPushed: View {
    @Bindable var pages: Pages
    @State private var shows = true

    var body: some View {
        Color.clear.sheet(isPresented: $shows) {
            TitleSheet {
                ScrollView { Text("Title") }
                    .titleSheetBar {}
                    .navigationDestination(isPresented: Binding { !pages.path.isEmpty } set: { if !$0 { pages.path = [] } }) {
                        ScrollView { Text("Pushed") }.titleSheetBar {}
                    }
            }
        }
    }
}

/// A sheet with its bar, shown over a page.
private struct SheetWithBar: View {
    @State private var shows = true

    var body: some View {
        Color.clear.sheet(isPresented: $shows) {
            ScrollView { Text("Sheet") }.sheetBar("Free up space", subtitle: "Checked now")
        }
    }
}

/// Free up space, opened over a page.
private struct FreeUpSpaceOverRoot: View {
    @State private var shows = true

    var body: some View {
        Color.clear.sheet(isPresented: $shows) { FreeUpSpaceSheet() }
    }
}

/// A tab's root page, and the pages pushed on it.
private struct RootAndPushed: View {
    @Bindable var pages: Pages

    var body: some View {
        NavigationStack(path: $pages.path) {
            Screen { Text("Root") } content: { EmptyView() }
                .navigationDestination(for: Int.self) { _ in
                    Screen(swipeableRows: pages.swipeable) { Text("Pushed") } content: { Text("Row") }
                }
        }
    }
}
