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

    /// A page that fills (the Home) keeps the view taking the room left at its foot, over the tab
    /// bar's clearance, however short the content.
    @Test func aPageThatFillsKeepsItsLastViewAtItsFoot() async throws {
        let foot = try await Self.foot(fillsPage: true)
        #expect(abs(foot.maxY - (foot.pageMaxY - Metrics.tabBarClearance)) < 1, "\(foot.maxY) in \(foot.pageMaxY)")
    }

    /// Any other page leaves its content where it ends.
    @Test func aPageThatDoesNotFillLeavesItsLastViewUnderTheContent() async throws {
        let foot = try await Self.foot(fillsPage: false)
        #expect(foot.maxY < foot.pageMaxY / 2, "\(foot.maxY) in \(foot.pageMaxY)")
    }

    /// Where a short page's last view ends, and where the page itself does, on the screen.
    private static func foot(fillsPage: Bool) async throws -> Foot {
        let foot = Foot()
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ShortPage(fillsPage: fillsPage, foot: foot))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        for _ in 0..<30 where foot.maxY == 0 || foot.pageMaxY == 0 {
            try await Task.sleep(for: .milliseconds(100))
        }
        // The page's height is measured, then laid out with.
        try await Task.sleep(for: .milliseconds(300))
        return foot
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

/// Where `ShortPage`'s last view and the page end, on the screen.
@MainActor @Observable
private final class Foot {
    var maxY: CGFloat = 0
    var pageMaxY: CGFloat = 0
}

/// A page with little on it, its last view taking the room left, as the Home's Edit Home does.
private struct ShortPage: View {
    let fillsPage: Bool
    let foot: Foot

    var body: some View {
        NavigationStack {
            Screen(fillsPage: fillsPage) { Text("Short") } content: {
                Text("Row")
                Color.clear
                    .frame(height: 10)
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { foot.maxY = $0 }
                    .frame(maxHeight: .infinity, alignment: .bottom)
            }
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { foot.pageMaxY = $0 }
        }
    }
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
