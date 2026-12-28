import UIKit
import UserNotifications

/// Alerts arrive as plain notifications: the app asks once, registers with APNs, and hands the
/// device token to the server, which sends them.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /// Every device token APNs gives this app, as hex.
    static let tokens = AsyncStream<String>.makeStream()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        UNUserNotificationCenter.current().setNotificationCategories(FixNotification.categories)
        AppLog.info("Launched Quai \(Diagnostics.appVersion(.main)) on \(Diagnostics.systemVersion)")
        CrashReports.start()
        Task { await PendingReports.flush() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Notifications.registrationFailure = nil
        Self.tokens.continuation.yield(deviceToken.hexString)
    }

    /// No token from APNs: Settings → Alerts and Upcoming say why, rather than alerts that never come.
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        Notifications.registrationFailure = error.localizedDescription
        AppLog.error("No notification token from APNs: \(error.localizedDescription)", .push)
    }

    /// An alert that comes while the app is open still shows as a banner.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    /// A notification tapped: one that names a screen (`open`) opens it, Spotted's the page of its
    /// Share (`share`, with its `source`). A fix's button (Keep, Let it go) acts on its fix instead,
    /// without opening the app.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let userInfo = response.notification.request.content.userInfo
        if let choice = FixNotification.choice(action: response.actionIdentifier, fixId: userInfo["fix"] as? String) {
            await FixNotification.send(choice)
            return
        }
        let open = userInfo["open"] as? String
        let share = NotifiedShare(open: open, id: userInfo["share"] as? String, source: userInfo["source"] as? String)
        await MainActor.run { NotificationTaps.shared.didTap(open: open, share: share) }
    }
}

/// The Share a Spotted notification names: its page opens when it's tapped.
struct NotifiedShare: Hashable, Identifiable, Sendable {
    let id: String
    /// Where its link comes from: its page says it until the Share is read.
    let source: String

    /// What `open` says in a notification that names a Share.
    static let opens = "share"

    /// Nil for any other notification (`open` isn't `share`), or one that names no Share.
    init?(open: String?, id: String?, source: String?) {
        guard open == Self.opens, let id, !id.isEmpty else { return nil }
        self.init(id: id, source: source ?? "")
    }

    init(id: String, source: String) {
        self.id = id
        self.source = source
    }
}

/// What a tapped notification opens.
@MainActor @Observable
final class NotificationTaps {
    static let shared = NotificationTaps()

    /// The screen it named, until it's left; one named by a later tap takes its place.
    var opened: NotifiedScreen?
    /// The Share it named, until its page is left; one named by a later tap takes its place.
    var share: NotifiedShare?
    /// How many were tapped, whatever they open: What's new gives way to each.
    private(set) var count = 0
    /// How many opened something over the Home, the same screen again included: each brings the Home tab.
    private(set) var toHome = 0

    func didTap(open: String?, share: NotifiedShare? = nil) {
        count += 1
        // A screen is pushed on the Home: a Share's page left open would hide it.
        if let screen = open.flatMap(NotifiedScreen.init) {
            opened = screen
            self.share = nil
            toHome += 1
        }
        // A Share's page opens over the Home: a screen named by an earlier tap would be pushed under it.
        if let share {
            self.share = share
            opened = nil
            toHome += 1
        }
    }
}

@MainActor
enum Notifications {
    /// Why APNs gave no token at the last registration; nil once it gave one.
    static var registrationFailure: String?

    /// Asks for notifications (iOS only asks once), then registers with APNs when they're allowed.
    /// Called each time the app comes to the front: APNs hands the token again, and it reaches
    /// Quai Home even if an earlier send failed.
    static func register() async {
        let allowed = await (try? UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
        if allowed { UIApplication.shared.registerForRemoteNotifications() }
    }
}
