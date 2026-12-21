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

    /// A notification tapped: one that names a screen (`open`) opens it. A fix's button (Keep, Let it
    /// go) acts on its fix instead, without opening the app.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let userInfo = response.notification.request.content.userInfo
        if let choice = FixNotification.choice(action: response.actionIdentifier, fixId: userInfo["fix"] as? String) {
            await FixNotification.send(choice)
            return
        }
        let open = userInfo["open"] as? String
        await MainActor.run { NotificationTaps.shared.didTap(open: open) }
    }
}

/// What a tapped notification opens. `opensFixes`: the To fix list, over the Home (a fix notified).
@MainActor @Observable
final class NotificationTaps {
    static let shared = NotificationTaps()

    var opensFixes = false
    /// How many were tapped, whatever they open: What's new gives way to each.
    private(set) var count = 0

    func didTap(open: String?) {
        count += 1
        if open == "fixes" { opensFixes = true }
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
