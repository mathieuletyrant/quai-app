import SwiftUI
import UserNotifications

typealias AlertKind = Components.Schemas.AlertKind
typealias GoneKind = Components.Schemas.GoneKind
typealias FixKind = Components.Schemas.FixKind

/// What a notification setting is about: what happens, and the services it comes from (by the
/// name the API gives them; none: any service).
protocol NotificationTopic {
    var services: [String] { get }
    var label: String { get }
}

extension NotificationTopic {
    /// Its services that Quai Home reaches (`home`, unknown: all of them); nil when it can't happen.
    func reached(by home: [String]?) -> [String]? {
        guard let home, !services.isEmpty else { return services }
        let reached = services.filter(home.contains)
        return reached.isEmpty ? nil : reached
    }
}

extension AlertKind: NotificationTopic {
    var services: [String] {
        switch self {
        case .serviceDown: []
        case .diskLow: ["radarr", "sonarr"]
        case .arrHealth: ["radarr", "sonarr", "prowlarr"]
        // The download clients that say whether peers reach them: rTorrent doesn't.
        case .notConnectable: ["qbittorrent", "transmission", "deluge"]
        case .vpnDown: ["gluetun"]
        }
    }

    var label: String {
        switch self {
        case .serviceDown: "Service down"
        case .diskLow: "Disk low"
        case .arrHealth: "*arr health"
        case .notConnectable: "Not connectable"
        case .vpnDown: "VPN down"
        }
    }
}

extension FixKind: NotificationTopic {
    var services: [String] {
        switch self {
        case .plannedDeletion: ["reclaimerr"]
        case .stuckRemoval: ["cleanuparr"]
        case .importBlocked, .noSource, .notMonitored: ["radarr", "sonarr"]
        case .lowRatio, .ratioBack: ["prowlarr"]
        }
    }

    var label: String {
        switch self {
        case .plannedDeletion: "Planned deletion"
        case .importBlocked: "Import blocked"
        case .stuckRemoval: "Stuck removal"
        case .noSource: "No source"
        case .notMonitored: "Not monitored"
        case .lowRatio: "Low ratio"
        case .ratioBack: "Ratio back"
        }
    }

    /// Said after its services in This home, for a kind with no setting of its own to explain it.
    var homeDetail: String? {
        self == .ratioBack ? "A disabled tracker to enable again" : nil
    }

    /// What an iPhone that chose nothing hears of, as Quai Home has it: what goes away or stays
    /// stuck on its own, and a tracker's ratio (an account at risk, or one to use again).
    static let notifiedByDefault: [Self] = [.plannedDeletion, .importBlocked, .stuckRemoval, .lowRatio, .ratioBack]
}

extension Components.Schemas.DevicePreferences {
    /// The fixes this iPhone hears of when a new one appears: its choice, else the defaults.
    var notifiedFixes: [FixKind] { fixes ?? FixKind.notifiedByDefault }

    /// The alerts this iPhone is notified of: its choice, else every kind (Quai Home answers it).
    var notifiedAlertKinds: [AlertKind] { notifiedAlerts ?? AlertKind.allCases }
}

extension GoneKind: NotificationTopic {
    var services: [String] {
        switch self {
        case .plannedDeletion: ["reclaimerr"]
        case .stuckRemoval, .seedCleanup: ["cleanuparr"]
        }
    }

    var label: String {
        switch self {
        case .plannedDeletion: "Planned deletion"
        case .stuckRemoval: "Stuck removal"
        case .seedCleanup: "Seed cleanup"
        }
    }
}

/// The settings that can fire: those whose services Quai Home reaches, each with the services it
/// shows.
enum NotificationRows {
    /// How many of a page's notifications are on for this iPhone, out of those it can turn on: an
    /// alert or a fix the home doesn't watch can't notify (its settings unknown: all watched).
    static func count(
        _ page: NotificationPage,
        preferences: Components.Schemas.DevicePreferences,
        services: [String]?,
        alerts homeAlerts: Components.Schemas.AlertSettings? = nil,
        fixes homeFixes: Components.Schemas.FixSettings? = nil
    ) -> (on: Int, of: Int) {
        switch page {
        case .alerts:
            let offered = alerts(home: services).map(\.kind).filter { homeAlerts?.isWatched($0) ?? true }
            let wanted = Set(preferences.notifiedAlertKinds)
            // Quai Home offline: on offer when this home's Quai Home knows it.
            let offline = preferences.notifiedOffline
            return (
                offered.filter(wanted.contains).count + (offline == true ? 1 : 0),
                offered.count + (offline == nil ? 0 : 1)
            )
        case .toFix:
            let offered = fixes(home: services).map(\.kind).filter { homeFixes?.isWatched($0) ?? true }
            let wanted = Set(preferences.notifiedFixes)
            return (offered.filter(wanted.contains).count, offered.count)
        case .upcoming:
            let offered = gone(home: services).map(\.kind)
            let wanted = Set(preferences.gone ?? [])
            return (offered.filter(wanted.contains).count, offered.count)
        }
    }

    /// "2 of 3", "None": a page's row in Settings.
    static func summary(_ count: (on: Int, of: Int)) -> String {
        count.on == 0 ? "None" : "\(count.on) of \(count.of)"
    }

    /// An alert's or a fix's This iPhone switch: off and greyed while the home doesn't watch its
    /// kind; its choice is kept for when the home watches it again.
    static func notifies<Home: HomeWatching>(_ kind: Home.Kind, wanted: [Home.Kind], home: Home?) -> (isOn: Bool, enabled: Bool) {
        let watched = home?.isWatched(kind) ?? true
        return (watched && wanted.contains(kind), watched)
    }

    static func fixes(home: [String]?) -> [(kind: FixKind, services: [String])] {
        FixKind.allCases.compactMap { kind in kind.reached(by: home).map { (kind, $0) } }
    }

    static func alerts(home: [String]?) -> [(kind: AlertKind, services: [String])] {
        AlertKind.allCases.compactMap { kind in kind.reached(by: home).map { (kind, $0) } }
    }

    static func gone(home: [String]?) -> [(kind: GoneKind, services: [String])] {
        GoneKind.allCases.compactMap { kind in kind.reached(by: home).map { (kind, $0) } }
    }

    /// Each kind of a page turned on or off, kept in the kinds' own order.
    static func choosing<Kind: CaseIterable & Hashable>(_ kind: Kind, _ on: Bool, in chosen: [Kind]) -> [Kind] {
        var wanted = Set(chosen)
        if on { wanted.insert(kind) } else { wanted.remove(kind) }
        return Kind.allCases.filter(wanted.contains)
    }
}

/// A page of this iPhone's notifications in Settings: its alerts (something wrong that lasts), the
/// fixes it hears of (a decision waits), or what Upcoming showed as going once it's gone (the stack
/// did it on its own).
enum NotificationPage: CaseIterable {
    case alerts, toFix, upcoming

    var title: String {
        switch self {
        case .alerts: "Alerts"
        case .toFix: "To fix"
        case .upcoming: "Upcoming"
        }
    }

    var systemImage: String {
        switch self {
        case .alerts: "exclamationmark.triangle.fill"
        case .toFix: "wrench.and.screwdriver.fill"
        case .upcoming: "calendar"
        }
    }

    var color: Color {
        switch self {
        case .alerts: Palette.alert
        case .toFix: Palette.toFix
        case .upcoming: Palette.releases
        }
    }

    var subtitle: String {
        switch self {
        case .alerts: "Something wrong that lasts: a notification when it starts, another when it's over."
        case .toFix: "Waiting for your decision: a notification when a new one appears. A planned deletion again the day before."
        case .upcoming: "What Upcoming showed as going, once the stack did it on its own: one notification each."
        }
    }

    /// This iPhone's section: what its switches don't change.
    var footer: String {
        switch self {
        case .alerts: "Off: no notification on this iPhone. The alert still shows on the Home."
        case .toFix: "Off: no notification on this iPhone. It still shows on the To fix list."
        case .upcoming: "Off: no notification on this iPhone. Upcoming still shows what's going."
        }
    }
}

/// Settings → Alerts, To fix or Upcoming. Alerts and To fix: This home (which kinds Quai watches,
/// and an alert's threshold, the same for every iPhone), then This iPhone (the kinds it is notified
/// of). Upcoming: This iPhone only. Shown at once from what Connection kept, read again behind;
/// saved as they change.
struct NotificationSettingsView: View {
    let page: NotificationPage
    @Environment(Connection.self) private var connection
    @State private var allowed = true
    @State private var status: String?
    @State private var test = TestState.idle

    private var preferences: Components.Schemas.DevicePreferences? { connection.devicePreferences }
    private var home: Components.Schemas.AlertSettings? { connection.alertSettings }
    private var homeFixes: Components.Schemas.FixSettings? { connection.fixSettings }
    private var services: [String]? { connection.alerts?.services?.map(\.rawValue) }
    private var alertRows: [(kind: AlertKind, services: [String])] { NotificationRows.alerts(home: services) }
    private var goneRows: [(kind: GoneKind, services: [String])] { NotificationRows.gone(home: services) }
    private var fixRows: [(kind: FixKind, services: [String])] { NotificationRows.fixes(home: services) }

    /// The home's alert settings, saved as they change.
    private var homeSettings: Binding<Components.Schemas.AlertSettings> {
        Binding(get: { home ?? .standard }, set: { saveHome($0) })
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !allowed {
                    MessageTile(
                        title: "Notifications are off",
                        message: "Allow them in iPhone Settings.",
                        systemImage: "bell.slash.fill",
                        color: Palette.toFix
                    )
                } else if let failure = Notifications.registrationFailure {
                    MessageTile(
                        title: "No alerts on this iPhone yet",
                        message: "Apple gave Quai no notification token: \(failure)",
                        systemImage: "bell.slash.fill",
                        color: Palette.toFix
                    )
                }
                Text(page.subtitle)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 4)
                if page == .alerts, home != nil, !alertRows.isEmpty {
                    GroupedSection(header: "This home", footer: "For every iPhone: what Quai watches and when it's an alert.") {
                        HomeAlertRows(rows: alertRows, settings: homeSettings)
                    }
                }
                if page == .toFix, let homeFixes, !fixRows.isEmpty {
                    GroupedSection(header: "This home", footer: "For every iPhone: what shows on the To fix list.") {
                        HomeFixRows(
                            rows: fixRows,
                            trackers: connection.trackersTile ?? [],
                            settings: Binding(get: { homeFixes }, set: { saveHomeFixes($0) })
                        )
                    }
                }
                if let preferences {
                    iphoneSection(preferences)
                } else if status == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                }
                if page == .alerts {
                    GroupedSection(footer: test.footer) {
                        Button { sendTest() } label: {
                            ListRow(title: "Send a test notification", systemImage: "bell.badge.fill", iconColor: Palette.accent) {
                                if test == .sending { ProgressView() }
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(test == .sending)
                    }
                }
                if let status {
                    Text(status)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.toFix)
                        .padding(.horizontal, 8)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 8)
        }
        .background(Palette.background.ignoresSafeArea())
        .navigationTitle(page.title)
        .navigationBarTitleDisplayMode(.large)
        .toolbar(.visible, for: .navigationBar)
        .task { await refresh() }
    }

    /// This iPhone · Notify me when: its switches, each over the services it comes from.
    @ViewBuilder private func iphoneSection(_ preferences: Components.Schemas.DevicePreferences) -> some View {
        switch page {
        case .alerts where !alertRows.isEmpty:
            GroupedSection(header: "This iPhone · Notify me when", footer: page.footer) {
                ForEach(alertRows, id: \.kind) { row in
                    let notifies = NotificationRows.notifies(row.kind, wanted: preferences.notifiedAlertKinds, home: home)
                    NotificationToggle(
                        label: row.kind.label,
                        services: row.services,
                        isOn: Binding(get: { notifies.isOn }, set: { on in
                            save(\.notifiedAlerts, NotificationRows.choosing(row.kind, on, in: preferences.notifiedAlertKinds))
                        }),
                        unavailable: notifies.enabled ? nil : "Not watched for this home"
                    )
                }
                // Not an alert of the home's: Quai Cloud tells it, nothing at home could. A Quai Home
                // from before doesn't know it, and has no switch.
                if let notifiedOffline = preferences.notifiedOffline {
                    NotificationToggle(
                        label: "Quai Home offline",
                        services: ["home"],
                        isOn: Binding(get: { notifiedOffline }, set: { save(\.notifiedOffline, $0) }),
                        detail: "No answer for 30 minutes"
                    )
                }
            }
        case .toFix where !fixRows.isEmpty:
            GroupedSection(header: "This iPhone · Notify me when", footer: page.footer) {
                ForEach(fixRows, id: \.kind) { row in
                    let notifies = NotificationRows.notifies(row.kind, wanted: preferences.notifiedFixes, home: homeFixes)
                    NotificationToggle(
                        label: row.kind.label,
                        services: row.services,
                        isOn: Binding(get: { notifies.isOn }, set: { on in
                            save(\.fixes, NotificationRows.choosing(row.kind, on, in: preferences.notifiedFixes))
                        }),
                        unavailable: notifies.enabled ? nil : "Not watched for this home"
                    )
                }
            }
        case .upcoming where !goneRows.isEmpty:
            GroupedSection(header: "This iPhone · Notify me when", footer: page.footer) {
                ForEach(goneRows, id: \.kind) { row in
                    NotificationToggle(label: row.kind.label, services: row.services, isOn: Binding(
                        get: { (preferences.gone ?? []).contains(row.kind) },
                        set: { on in save(\.gone, NotificationRows.choosing(row.kind, on, in: preferences.gone ?? [])) }
                    ))
                }
            }
        default:
            EmptyView()
        }
    }

    /// Reads again what was shown from Connection's copy; a failure is said only when nothing was read.
    private func refresh() async {
        allowed = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .authorized
        // Which services Quai Home reaches: the rows that can happen.
        await connection.loadAlerts()
        // The trackers followed, each with its Low ratio threshold.
        if page == .toFix { await connection.loadTrackersTile() }
        do {
            try await connection.readPreferences()
            if page == .alerts { try await connection.loadAlertSettings() }
            if page == .toFix { try await connection.loadFixSettings() }
            status = nil
        } catch {
            let homeUnread = (page == .alerts && home == nil) || (page == .toFix && homeFixes == nil)
            if preferences == nil || homeUnread { status = error.message(replacing: status) }
        }
    }

    private func sendTest() {
        test = .sending
        Task {
            do {
                try await connection.sendTestNotification()
                test = .sent
            } catch {
                test = .failed(error.quaiMessage)
            }
        }
    }

    private func save<Value>(_ path: WritableKeyPath<Components.Schemas.DevicePreferences, Value?>, _ value: Value) {
        guard var next = preferences else { return }
        next[keyPath: path] = value
        let saved = next
        Task {
            do {
                try await connection.save(saved)
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }

    private func saveHome(_ settings: Components.Schemas.AlertSettings) {
        saving { try await connection.saveAlertSettings(settings) }
    }

    private func saveHomeFixes(_ settings: Components.Schemas.FixSettings) {
        saving { try await connection.saveFixSettings(settings) }
    }

    /// A save of the home's settings: what went wrong said under the page.
    private func saving(_ save: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await save()
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }
}

/// A setting's toggle: what it is about, over the services it comes from; greyed and off with why
/// when it can't be turned on.
struct NotificationToggle: View {
    let label: String
    let services: [String]
    @Binding var isOn: Bool
    var unavailable: String?
    /// Said after its services.
    var detail: String?

    var body: some View {
        Toggle(isOn: $isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                    .font(QuaiFont.body)
                    .foregroundStyle(unavailable == nil ? Palette.primaryText : Palette.secondaryText)
                if let unavailable {
                    Text(unavailable)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                } else {
                    ServiceLine(services: services, detail: detail.map { Text($0) })
                }
            }
        }
        .tint(.quaiAccent)
        .disabled(unavailable != nil)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(minHeight: 62)
    }
}

/// Where the test notification stands, as its footer says it.
enum TestState: Equatable {
    case idle, sending, sent
    case failed(String)

    var footer: String? {
        switch self {
        case .idle, .sending: nil
        case .sent: "Sent. Nothing? Check your Focus."
        case let .failed(reason): "Not sent: \(reason)"
        }
    }
}
