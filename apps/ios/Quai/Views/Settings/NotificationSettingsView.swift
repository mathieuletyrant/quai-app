import SwiftUI
import UserNotifications

typealias AlertKind = Components.Schemas.AlertKind

typealias GoneKind = Components.Schemas.GoneKind

typealias FixKind = Components.Schemas.FixKind

/// Settings → Alerts, To fix, Upcoming, Trackers or Spotted. Alerts and To fix: This home (which kinds Quai watches,
/// and an alert's threshold, the same for every iPhone), then This iPhone (the kinds it is notified
/// of). Upcoming, Trackers and Spotted: This iPhone only. Shown at once from what Connection kept, read again behind;
/// saved as they change.
struct NotificationSettingsView: View {
    let page: NotificationPage
    @Environment(Connection.self) private var connection
    @State private var allowed = true
    /// Why the page couldn't be read.
    @State private var status: String?
    /// The settings being saved: what went wrong is said under the page.
    @State private var saving = Asking()
    @State private var test = TestState.idle

    private var preferences: Components.Schemas.DevicePreferences? { connection.devicePreferences }
    private var home: Components.Schemas.AlertSettings? { connection.alertSettings }
    private var homeFixes: Components.Schemas.FixSettings? { connection.fixSettings }
    private var services: [String]? { connection.alerts?.services?.map(\.rawValue) }
    private var alertRows: [(kind: AlertKind, services: [String])] { NotificationRows.alerts(home: services, settings: home) }
    private var goneRows: [(kind: GoneKind, services: [String])] { NotificationRows.gone(home: services) }
    private var releaseServices: [String]? { NotificationRows.todaysReleases(home: services, version: connection.health?.version) }
    private var fixRows: [(kind: FixKind, services: [String])] { NotificationRows.fixes(home: services) }
    private var freeleechServices: [String]? { NotificationRows.freeleech(home: services, version: connection.health?.version) }
    private var spottedServices: [String]? { NotificationRows.spotted(home: services) }

    /// The home's alert settings, saved as they change.
    private var homeSettings: Binding<Components.Schemas.AlertSettings> {
        Binding(get: { home ?? .standard }, set: { saveHome($0) })
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !allowed {
                    MessageTile(
                        title: String(localized: "Notifications are off"),
                        message: String(localized: "Allow them in iPhone Settings."),
                        systemImage: "bell.slash.fill",
                        color: Palette.toFix
                    )
                } else if let failure = Notifications.registrationFailure {
                    MessageTile(
                        title: String(localized: "No alerts on this iPhone yet"),
                        message: String(localized: "Apple gave Quai no notification token: \(failure)"),
                        systemImage: "bell.slash.fill",
                        color: Palette.toFix
                    )
                }
                if let subtitle = page.subtitle {
                    Text(subtitle)
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.secondaryText)
                        .padding(.horizontal, 4)
                }
                if page == .alerts, home != nil, !alertRows.isEmpty {
                    GroupedSection(header: String(localized: "This home"), footer: String(localized: "For every iPhone: what Quai watches and when it's an alert.")) {
                        HomeAlertRows(rows: alertRows, settings: homeSettings)
                    }
                }
                if page == .toFix, let homeFixes, !fixRows.isEmpty {
                    GroupedSection(header: String(localized: "This home"), footer: String(localized: "For every iPhone: what shows on the To fix list.")) {
                        HomeFixRows(
                            rows: fixRows,
                            trackers: connection.trackersTile?.trackers ?? [],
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
                            ListRow(title: String(localized: "Send a test notification"), systemImage: "bell.badge.fill", iconColor: Palette.accent) {
                                if test == .sending { ProgressView() }
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(test == .sending)
                    }
                }
                if let status = saving.failure ?? status {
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
            GroupedSection(header: String(localized: "This iPhone · Notify me when"), footer: page.footer) {
                ForEach(alertRows, id: \.kind) { row in
                    let notifies = NotificationRows.notifies(row.kind, wanted: preferences.notifiedAlertKinds, home: home)
                    NotificationToggle(
                        label: row.kind.label,
                        services: row.services,
                        isOn: Binding(get: { notifies.isOn }, set: { on in
                            save(\.notifiedAlerts, NotificationRows.choosing(row.kind, on, in: preferences.notifiedAlertKinds))
                        }),
                        unavailable: notifies.enabled ? nil : String(localized: "Not watched for this home")
                    )
                }
            }
        case .toFix where !fixRows.isEmpty:
            GroupedSection(header: String(localized: "This iPhone · Notify me when"), footer: page.footer) {
                ForEach(fixRows, id: \.kind) { row in
                    let notifies = NotificationRows.notifies(row.kind, wanted: preferences.notifiedFixes, home: homeFixes)
                    NotificationToggle(
                        label: row.kind.label,
                        services: row.services,
                        isOn: Binding(get: { notifies.isOn }, set: { on in
                            save(\.fixes, NotificationRows.choosing(row.kind, on, in: preferences.notifiedFixes))
                        }),
                        unavailable: notifies.enabled ? nil : String(localized: "Not watched for this home")
                    )
                }
            }
        case .upcoming where !goneRows.isEmpty || releaseServices != nil:
            GroupedSection(header: String(localized: "This iPhone · Notify me when"), footer: page.footer) {
                if let releaseServices {
                    TodaysReleasesRows(services: releaseServices, time: Binding(
                        get: { preferences.todaysReleasesAt },
                        set: { save(\.todaysReleasesAt, $0) }
                    ))
                }
                ForEach(goneRows, id: \.kind) { row in
                    NotificationToggle(label: row.kind.label, services: row.services, isOn: Binding(
                        get: { (preferences.gone ?? []).contains(row.kind) },
                        set: { on in save(\.gone, NotificationRows.choosing(row.kind, on, in: preferences.gone ?? [])) }
                    ))
                }
            }
        case .trackers:
            if let freeleechServices {
                GroupedSection(header: String(localized: "This iPhone · Notify me when"), footer: page.footer) {
                    NotificationToggle(label: FreeleechTopic().label, services: freeleechServices, isOn: Binding(
                        get: { preferences.notifiesFreeleech },
                        set: { on in save(\.freeleech, on) }
                    ))
                }
            }
        case .spotted:
            if let spottedServices {
                GroupedSection(header: String(localized: "This iPhone · Notify me when"), footer: page.footer) {
                    NotificationToggle(label: SpottedTopic().label, services: spottedServices, isOn: Binding(
                        get: { preferences.notifiesSpotted },
                        set: { on in save(\.spotted, on) }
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

    private func save<Value>(_ path: WritableKeyPath<Components.Schemas.DevicePreferences, Value?>, _ value: Value?) {
        guard var next = preferences else { return }
        next[keyPath: path] = value
        let saved = next
        saving.run(felt: false) { try await connection.save(saved) }
    }

    private func saveHome(_ settings: Components.Schemas.AlertSettings) {
        saving.run(felt: false) { try await connection.saveAlertSettings(settings) }
    }

    private func saveHomeFixes(_ settings: Components.Schemas.FixSettings) {
        saving.run(felt: false) { try await connection.saveFixSettings(settings) }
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

/// Today's releases: its toggle, then, on, the time of day it comes at.
struct TodaysReleasesRows: View {
    let services: [String]
    /// "09:00"; nil: off.
    @Binding var time: String?

    var body: some View {
        NotificationToggle(label: TodaysReleases().label, services: services, isOn: Binding(
            get: { time != nil },
            set: { on in time = on ? TodaysReleases.standardTime : nil }
        ))
        if let time {
            DatePicker(selection: Binding(
                get: { TodaysReleases.date(at: time) },
                set: { self.time = TodaysReleases.time(of: $0) }
            ), displayedComponents: .hourAndMinute) {
                Text("At").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
            }
            .environment(\.timeZone, .gmt)
            .tint(.quaiAccent)
            .padding(.horizontal, 14)
            .rowHeight(48)
        }
    }
}

/// Where the test notification stands, as its footer says it.
enum TestState: Equatable {
    case idle, sending, sent
    case failed(String)

    var footer: String? {
        switch self {
        case .idle, .sending: nil
        case .sent: String(localized: "Sent. Nothing? Check your Focus.")
        case let .failed(reason): String(localized: "Not sent: \(reason)")
        }
    }
}
