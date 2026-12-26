import ActivityKit
import Foundation
import OpenAPIRuntime

// What this iPhone tells Quai Home of itself: its tokens, its time zone, its language, a test notification.
extension Connection {
    /// Sends this iPhone the test notification: Quai Home, Quai Cloud, Apple, then this iPhone. The
    /// notification token goes first, so the test also mends an iPhone whose token never arrived.
    func sendTestNotification() async throws {
        let client = try await requiredClient()
        if let notificationToken {
            _ = try await client.updateDevice(body: .json(.init(notificationToken: notificationToken))).noContent
        }
        _ = try await client.sendTestNotification().noContent
    }

    /// Told each time the app comes to the front: the time zone (the home's evening follows it), the language
    /// the app is shown in (Quai Home writes this iPhone's notifications and Live Activities in it) and
    /// the notification token, so a send that failed before is made good. Quiet as the Focus filter
    /// is now goes with what is still pending: the filter tells it only when a Focus starts or ends,
    /// and a report lost then would leave the iPhone quiet until the next Focus.
    func reportDevice() async {
        let zone = TimeZone.current.identifier
        let token = notificationToken
        await send { client in
            _ = try await client.updateDevice(body: .json(.init(timeZone: zone, language: BearerMiddleware.language, notificationToken: token)))
        }
        if let quiet = await QuietFilter.isQuiet() {
            await PendingReports.report(.quiet(quiet))
        } else {
            await PendingReports.flush()
        }
    }

    /// The token that lets the server start a Live Activity on this iPhone. Runs as long as the app does.
    func watchPushToStartTokens() async {
        for await data in Activity<QuaiActivityAttributes>.pushToStartTokenUpdates {
            await didReceivePushToStartToken(data.hexString)
        }
    }

    /// The notification token for alerts, each time APNs gives one. A token already known is sent
    /// with the app's report when it comes to the front (`reportDevice`).
    func watchNotificationTokens() async {
        for await hex in AppDelegate.tokens.stream where hex != notificationToken {
            notificationToken = hex
            await send { client in
                _ = try await client.updateDevice(body: .json(.init(notificationToken: hex)))
            }
        }
    }

    private func didReceivePushToStartToken(_ hex: String) async {
        pushToStartToken = hex
        await send { client in
            _ = try await client.updateDevice(body: .json(.init(pushToStartToken: hex)))
        }
    }
}
