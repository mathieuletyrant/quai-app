import UIKit
import UserNotifications

/// Alerts arrive as plain notifications: the app asks once, registers with APNs, and hands the
/// device token to the server, which sends them.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /// Every device token APNs gives this app, as hex.
    static let tokens = AsyncStream<String>.makeStream()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        ActivityTokens.watch()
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
    }

    /// An alert that comes while the app is open still shows as a banner.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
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
