import SwiftUI
import WidgetKit

/// The tabs of the floating tab bar.
enum AppTab: Hashable {
    case home, library, activity, settings, search
}

/// The taps on the Home's tab while the Home tab is the one on screen: each takes the Home back to its
/// first board (GLOSSARY: Board). A tap that comes from another tab opens the Home where it was.
struct HomeTabTaps: Equatable {
    private(set) var count = 0

    mutating func tapped(_ next: AppTab, on current: AppTab) {
        if next == .home, current == .home { count += 1 }
    }
}

/// When the tab on screen reads again: each time it opens and each time the app comes back to the
/// front on it, once. The app opens inactive, then active: opened and come to the front at launch,
/// it reads once, not twice.
struct TabOpening: Equatable {
    let tab: AppTab
    let active: Bool

    /// In the background or on its way there, nothing: it reads once back in front.
    var reads: Bool { active }
}

@main
struct QuaiApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var connection = Connection()
    @State private var pendingLink: PairingLink?
    /// The search, opened from the Lock Screen widget or the control.
    @State private var searchLink: SearchLink?
    /// A title another app opens Quai on (GLOSSARY: Title link).
    @State private var titleLink: TitleLink?
    @State private var whatsNew = WhatsNewOpening()
    @Environment(\.scenePhase) private var scenePhase
    /// Chosen in Settings; a value this app no longer knows reads as Automatic.
    @AppStorage(Appearance.storageKey) private var appearance = Appearance.automatic

    var body: some Scene {
        WindowGroup {
            RootView(pendingLink: $pendingLink, searchLink: $searchLink, titleLink: $titleLink, whatsNew: whatsNew)
                .environment(connection)
                .preferredColorScheme(appearance.colorScheme)
                .largestTextSize()
                // The Camera app opens the console's QR code as a quai://pair link; the Lock
                // Screen's widget and control, quai://search; another app, a title's link; Quai's
                // share sheet, a Share's; a Widget, its screen.
                .onOpenURL { url in
                    whatsNew.giveWay()
                    if let link = PairingLink(url) { pendingLink = link }
                    if let link = SearchLink(url) { searchLink = link }
                    // Not paired, there is no home to ask: the link is dropped.
                    if connection.isPaired, let link = TitleLink(url) { titleLink = link }
                    if connection.isPaired, let link = WidgetLink(url) { NotificationTaps.shared.didTap(open: link.screen.rawValue) }
                    // Its page opens as from a Spotted notification, tapped.
                    if connection.isPaired, let link = ShareLink(url) {
                        let share = NotifiedShare(id: link.id, source: link.source)
                        NotificationTaps.shared.didTap(open: NotifiedShare.opens, share: share)
                    }
                }
                .onContinueUserActivity(NSUserActivityTypeLiveActivity) { _ in whatsNew.giveWay() }
                .task {
                    await whatsNew.launched(isPaired: connection.isPaired) {
                        await connection.loadHealth()
                        return connection.health?.version
                    }
                }
                .task { await connection.watchNetwork() }
                .task { await connection.watchPushToStartTokens() }
                .task { await connection.watchActivities() }
                .task { await connection.watchNotificationTokens() }
                // Asked once paired: alerts mean nothing before there is a server to send them.
                .task(id: connection.isPaired) {
                    if connection.isPaired { await Notifications.register() }
                }
                .task { DemoActivity.startIfRequested() }
                #if DEBUG
                .task { await PreviewPairing.pairIfRequested(connection) }
                #endif
                // The live bar shows on every tab: the running activities are read while the app is in front.
                .task(id: connection.isPaired && scenePhase == .active) {
                    guard connection.isPaired, scenePhase == .active else { return }
                    while !Task.isCancelled {
                        await connection.refresh()
                        try? await Task.sleep(for: .seconds(15))
                    }
                }
                // Activities swiped away while the app wasn't running: the server learns it here.
                .onChange(of: scenePhase, initial: true) { _, phase in
                    AppLog.info("App \(String(describing: phase))")
                    if phase == .active {
                        connection.didBecomeActive()
                        Task { await connection.reportShownActivities() }
                        Task { await connection.reportDevice() }
                        Task { if connection.isPaired { await Notifications.register() } }
                    }
                    // The app left, the Widgets show what was just done in it.
                    if phase == .background { WidgetCenter.shared.reloadAllTimelines() }
                }
        }
        // What Quai Home didn't get yet, sent again when iOS grants the app a refresh.
        .backgroundTask(.appRefresh(PendingReports.refreshIdentifier)) {
            await PendingReports.flush()
        }
    }
}

/// What the window shows: the tabs once paired, the pairing screen before. The screenshot tests
/// host it as is, on a given tab.
struct RootView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @Binding var pendingLink: PairingLink?
    @Binding var searchLink: SearchLink?
    @Binding var titleLink: TitleLink?
    @State private var tab: AppTab
    @State private var homeTabTaps = HomeTabTaps()
    @State private var showsLive: Bool
    @State private var taps = NotificationTaps.shared
    /// The Home opens being arranged (the screenshots).
    private let editsHome: Bool
    /// What's new, opened by itself after an update.
    @Bindable private var whatsNew: WhatsNewOpening

    init(
        pendingLink: Binding<PairingLink?>,
        searchLink: Binding<SearchLink?> = .constant(nil),
        titleLink: Binding<TitleLink?> = .constant(nil),
        whatsNew: WhatsNewOpening = WhatsNewOpening(),
        tab: AppTab = .home,
        showsLive: Bool = false,
        editsHome: Bool = false
    ) {
        _pendingLink = pendingLink
        _searchLink = searchLink
        _titleLink = titleLink
        _tab = State(initialValue: tab)
        _showsLive = State(initialValue: showsLive)
        self.editsHome = editsHome
        self.whatsNew = whatsNew
    }

    private var opening: TabOpening {
        TabOpening(tab: tab, active: scenePhase == .active)
    }

    /// The bar sets its selection again when the tab on screen is tapped: a setter of our own hears it.
    private var tappedTab: Binding<AppTab> {
        Binding {
            tab
        } set: { next in
            homeTabTaps.tapped(next, on: tab)
            tab = next
        }
    }

    var body: some View {
        Group {
            if connection.isPaired {
                TabView(selection: tappedTab) {
                    Tab("Home", systemImage: "house.fill", value: AppTab.home) { HomeView(tab: $tab, tabTaps: homeTabTaps, editing: editsHome) }
                    Tab("Library", systemImage: "film.stack", value: AppTab.library) { LibraryView { tab = .search } }
                    Tab("Activity", systemImage: "waveform.path.ecg", value: AppTab.activity) { ActivityListView() }
                    Tab("Settings", systemImage: "gearshape", value: AppTab.settings) { SettingsView() }
                    Tab("Search", systemImage: "magnifyingglass", value: AppTab.search, role: .search) { SearchView(link: $searchLink, titleLink: $titleLink) }
                }
                .modifier(LiveAccessory(live: LiveNow(Today(connection.activities, subjects: connection.flowSubjects)), tab: tab) { showsLive = true })
                .sheet(isPresented: $showsLive) { LiveSheet() }
                .task(id: opening) {
                    if opening.reads { await connection.reload(opening.tab) }
                }
                // The server answers again: what the tab showed while it didn't is read again.
                .onChange(of: connection.lastError == nil) { _, reached in
                    if reached { Task { await connection.reload(tab) } }
                }
                // A notification that names a screen, tapped: the Home opens it (`HomeView`).
                .onChange(of: taps.opened) { _, screen in
                    if screen != nil {
                        showsLive = false
                        tab = .home
                    }
                }
                // A Spotted notification, tapped: the Home opens its Share's page.
                .onChange(of: taps.share) { _, share in
                    if share != nil {
                        showsLive = false
                        tab = .home
                    }
                }
                .onChange(of: searchLink, initial: true) { _, link in
                    if link != nil { openSearch() }
                }
                .onChange(of: titleLink, initial: true) { _, link in
                    if link != nil { openSearch() }
                }
            } else {
                PairingView(link: $pendingLink)
            }
        }
        .tint(.quaiAccent)
        .sheet(isPresented: $whatsNew.isShown, onDismiss: { whatsNew.closed() }, content: {
            WhatsNewView(novelties: whatsNew.shown)
        })
        // One tapped to launch the app may come before this view.
        .onChange(of: taps.count, initial: true) { _, count in
            if count > 0 { whatsNew.giveWay() }
        }
        .onChange(of: tab) { whatsNew.giveWay() }
        .onChange(of: showsLive) { whatsNew.giveWay() }
    }
}

extension RootView {
    /// Live now is a sheet over every tab: left open, it would hide the Search a link opens.
    private func openSearch() {
        showsLive = false
        tab = .search
    }
}

/// The live bar under the tabs, only while something plays or downloads, and not over the Activity tab.
private struct LiveAccessory: ViewModifier {
    let live: LiveNow
    let tab: AppTab
    let open: () -> Void

    func body(content: Content) -> some View {
        #if compiler(>=6.2.1)
        if #available(iOS 26.1, *) {
            content.tabViewBottomAccessory(isEnabled: live.showsBar(over: tab)) { LiveBar(live: live, open: open) }
        } else {
            // iOS 26.0 can't take the bar away: it stays, over Activity too.
            content.tabViewBottomAccessory { LiveBar(live: live, open: open) }
        }
        #else
        content.tabViewBottomAccessory { LiveBar(live: live, open: open) }
        #endif
    }
}
