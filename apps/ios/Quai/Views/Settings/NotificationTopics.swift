import SwiftUI
import UserNotifications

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
        // The services whose webhook starts a download's activity.
        case .noWebhook: ["radarr", "sonarr"]
        }
    }

    var label: String {
        switch self {
        case .serviceDown: String(localized: "Service down")
        case .diskLow: String(localized: "Disk low")
        case .arrHealth: String(localized: "*arr health")
        case .notConnectable: String(localized: "Not connectable")
        case .vpnDown: String(localized: "VPN down")
        case .noWebhook: String(localized: "No webhook")
        }
    }
}

extension FixKind: NotificationTopic {
    var services: [String] {
        switch self {
        case .plannedDeletion: ["reclaimerr", "maintainerr"]
        case .stuckRemoval: ["cleanuparr"]
        case .importBlocked, .noSource, .notMonitored: ["radarr", "sonarr"]
        case .lowRatio, .ratioBack: ["prowlarr"]
        }
    }

    var label: String {
        switch self {
        case .plannedDeletion: String(localized: "Planned deletion")
        case .importBlocked: String(localized: "Import blocked")
        case .stuckRemoval: String(localized: "Stuck removal")
        case .noSource: String(localized: "No source")
        case .notMonitored: String(localized: "Not monitored")
        case .lowRatio: String(localized: "Low ratio")
        case .ratioBack: String(localized: "Ratio back")
        }
    }

    /// Said after its services in This home, for a kind with no setting of its own to explain it.
    var homeDetail: String? {
        self == .ratioBack ? String(localized: "A disabled tracker to enable again") : nil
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

    /// Whether this iPhone is notified of what Spotarr spotted in the links it shared: its choice, else it is.
    var notifiesSpotted: Bool { spotted ?? true }

    /// Whether this iPhone is notified when a tracker's freeleech starts: its choice, else it is.
    var notifiesFreeleech: Bool { freeleech ?? true }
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
        case .plannedDeletion: String(localized: "Planned deletion")
        case .stuckRemoval: String(localized: "Stuck removal")
        case .seedCleanup: String(localized: "Seed cleanup")
        }
    }
}

/// Today's releases (GLOSSARY): one notification a day, at the time this iPhone chose.
struct TodaysReleases: NotificationTopic {
    /// The time it's turned on at.
    static let standardTime = "09:00"

    let services = ["radarr", "sonarr"]
    let label = String(localized: "Today's releases")

    /// "09:00" as its picker holds it, on a day of its own in GMT: a time of day, the home's, whatever
    /// this iPhone's time zone. One it can't read is the standard time.
    static func date(at time: String) -> Date {
        minutes(time).map { Date(timeIntervalSinceReferenceDate: Double($0) * 60) } ?? date(at: standardTime)
    }

    /// The picker's date as "09:00", whatever the iPhone's language.
    static func time(of date: Date) -> String {
        let minutes = Int(date.timeIntervalSinceReferenceDate / 60) % 1440
        let hour = String(format: "%02d", minutes / 60)
        return hour + ":" + String(format: "%02d", minutes % 60)
    }

    private static func minutes(_ time: String) -> Int? {
        let parts = time.split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2, 0..<24 ~= parts[0], 0..<60 ~= parts[1] else { return nil }
        return parts[0] * 60 + parts[1]
    }
}

/// Spotted (GLOSSARY): one notification when the Identification of a link shared from this iPhone ends.
struct SpottedTopic: NotificationTopic {
    let services = ["spotarr"]
    let label = String(localized: "Spotted")
}

/// Freeleech (GLOSSARY): one notification when a tracker's starts.
struct FreeleechTopic: NotificationTopic {
    let services = ["prowlarr"]
    let label = String(localized: "Freeleech")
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
        fixes homeFixes: Components.Schemas.FixSettings? = nil,
        homeVersion: String? = nil
    ) -> (on: Int, of: Int) {
        switch page {
        case .alerts:
            let offered = alerts(home: services, settings: homeAlerts).map(\.kind).filter { homeAlerts?.isWatched($0) ?? true }
            let wanted = Set(preferences.notifiedAlertKinds)
            return (offered.filter(wanted.contains).count, offered.count)
        case .toFix:
            let offered = fixes(home: services).map(\.kind).filter { homeFixes?.isWatched($0) ?? true }
            let wanted = Set(preferences.notifiedFixes)
            return (offered.filter(wanted.contains).count, offered.count)
        case .upcoming:
            let offered = gone(home: services).map(\.kind)
            let wanted = Set(preferences.gone ?? [])
            let releases = todaysReleases(home: services, version: homeVersion) != nil
            let notified = releases && preferences.todaysReleasesAt != nil
            return (offered.filter(wanted.contains).count + (notified ? 1 : 0), offered.count + (releases ? 1 : 0))
        case .trackers:
            let offered = freeleech(home: services, version: homeVersion) != nil
            return (offered && preferences.notifiesFreeleech ? 1 : 0, offered ? 1 : 0)
        case .spotted:
            let offered = spotted(home: services) != nil
            return (offered && preferences.notifiesSpotted ? 1 : 0, offered ? 1 : 0)
        }
    }

    /// The pages Settings lists: Trackers only when a freeleech can be notified, Spotted only in a home with Spotarr.
    static func pages(home: [String]?, version: String?) -> [NotificationPage] {
        NotificationPage.allCases.filter { page in
            switch page {
            case .alerts, .toFix, .upcoming: true
            case .trackers: freeleech(home: home, version: version) != nil
            case .spotted: spotted(home: home) != nil
            }
        }
    }

    /// The service the trackers come from; nil when a freeleech isn't on offer: a home without Prowlarr, or a
    /// Quai Home from before it (Temporary, docs/temporary-code.md: its `version`, here and in `pages`).
    static func freeleech(home: [String]?, version: String?) -> [String]? {
        WhatsNew.home(version, has: WhatsNew.freeleechHome) ? FreeleechTopic().reached(by: home) : nil
    }

    /// The service Spotted comes from; nil when it isn't on offer: a home without Spotarr.
    static func spotted(home: [String]?) -> [String]? {
        SpottedTopic().reached(by: home)
    }

    /// "2 of 3", "None": a page's row in Settings.
    static func summary(_ count: (on: Int, of: Int)) -> String {
        count.on == 0 ? String(localized: "None.notifications", defaultValue: "None") : String(localized: "\(count.on) of \(count.of)")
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

    /// `settings`: the home's, once read. A Quai Home from before No webhook says nothing of it there
    /// and never raises it: it isn't on offer.
    static func alerts(
        home: [String]?,
        settings: Components.Schemas.AlertSettings? = nil
    ) -> [(kind: AlertKind, services: [String])] {
        let untold: Set<AlertKind> = settings.map { $0.noWebhook == nil ? [.noWebhook] : [] } ?? []
        return AlertKind.allCases.filter { !untold.contains($0) }
            .compactMap { kind in kind.reached(by: home).map { (kind, $0) } }
    }

    static func gone(home: [String]?) -> [(kind: GoneKind, services: [String])] {
        GoneKind.allCases.compactMap { kind in kind.reached(by: home).map { (kind, $0) } }
    }

    /// The services today's releases come from; nil when it isn't on offer: no Radarr nor Sonarr, or a
    /// Quai Home from before it.
    static func todaysReleases(home: [String]?, version: String?) -> [String]? {
        WhatsNew.home(version, has: WhatsNew.todaysReleasesHome) ? TodaysReleases().reached(by: home) : nil
    }

    /// Each kind of a page turned on or off, kept in the kinds' own order.
    static func choosing<Kind: CaseIterable & Hashable>(_ kind: Kind, _ on: Bool, in chosen: [Kind]) -> [Kind] {
        var wanted = Set(chosen)
        if on { wanted.insert(kind) } else { wanted.remove(kind) }
        return Kind.allCases.filter(wanted.contains)
    }
}

/// A page of this iPhone's notifications in Settings: its alerts (something wrong that lasts), the
/// fixes it hears of (a decision waits), or Upcoming's: today's releases, and what it showed as going
/// once it's gone (the stack did it on its own); Trackers': a freeleech that starts; or Spotted: what
/// Spotarr found in a link it shared.
enum NotificationPage: CaseIterable {
    case alerts, toFix, upcoming, trackers, spotted

    var title: String {
        switch self {
        case .alerts: String(localized: "Alerts")
        case .toFix: String(localized: "To fix")
        case .upcoming: String(localized: "Upcoming")
        case .trackers: String(localized: "Trackers")
        case .spotted: String(localized: "Spotted")
        }
    }

    var systemImage: String {
        switch self {
        case .alerts: "exclamationmark.triangle.fill"
        case .toFix: "wrench.and.screwdriver.fill"
        case .upcoming: "calendar"
        case .trackers: "antenna.radiowaves.left.and.right"
        case .spotted: "sparkle.magnifyingglass"
        }
    }

    var color: Color {
        switch self {
        case .alerts: Palette.alert
        case .toFix: Palette.toFix
        case .upcoming: Palette.releases
        case .trackers: Palette.trackers
        case .spotted: Palette.services["spotarr"] ?? Palette.accent
        }
    }

    /// What its notifications are; nil when its rows are enough.
    var subtitle: String? {
        switch self {
        case .alerts: String(localized: "Something wrong that lasts: a notification when it starts, another when it's over.")
        case .toFix: String(localized: "Waiting for your decision: a notification when a new one appears. A planned deletion again the day before.")
        case .upcoming: String(localized: "What's out today, and what Upcoming showed as going, once it's gone.")
        case .trackers: nil
        case .spotted: String(localized: "A link shared from this iPhone: a notification when its identification ends, unless you were still looking at it.")
        }
    }

    /// This iPhone's section: what its switches don't change; nil when its rows are enough.
    var footer: String? {
        switch self {
        case .alerts: String(localized: "Off: no notification on this iPhone. The alert still shows on the Home.")
        case .toFix: String(localized: "Off: no notification on this iPhone. It still shows on the To fix list.")
        case .upcoming: String(localized: "Off: no notification on this iPhone. It still shows in Upcoming.")
        case .trackers: nil
        case .spotted: String(localized: "Off: no notification on this iPhone. What was spotted still shows in the app.")
        }
    }
}
