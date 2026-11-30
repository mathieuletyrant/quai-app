#if !INTENTS_EXTENSION
import BackgroundTasks
#endif
import Foundation

/// One thing this iPhone tells Quai Home without a screen: quiet as its Focus filter said, or the
/// push token of one Live Activity. Sending one again does no harm.
enum Report: Codable, Equatable, Sendable {
    case quiet(Bool)
    case activityToken(key: String, token: String)

    /// What it is about: a newer report on the same subject replaces it.
    var subject: String {
        switch self {
        case .quiet: "quiet"
        case let .activityToken(key, _): "activity:\(key)"
        }
    }

    func send(with client: Client) async throws {
        switch self {
        case let .quiet(quiet):
            _ = try await client.updateDevice(body: .json(.init(quiet: quiet))).noContent
        case let .activityToken(key, token):
            _ = try await client.reportActivityToken(body: .json(.init(mediaKey: key, pushToken: token))).noContent
        }
    }
}

/// The reports Quai Home didn't get yet, oldest first, the latest value per subject.
struct ReportQueue: Codable, Equatable, Sendable {
    /// Activity tokens past this many are dropped, oldest first: their activities are long over.
    static let limit = 32

    private(set) var reports: [Report] = []

    var next: Report? { reports.first }

    mutating func add(_ report: Report) {
        reports.removeAll { $0.subject == report.subject }
        reports.append(report)
        while reports.count > Self.limit, let oldest = reports.firstIndex(where: { $0.subject != "quiet" }) {
            reports.remove(at: oldest)
        }
    }

    /// Quai Home got it: gone, unless a newer value on the same subject came in meanwhile.
    mutating func delivered(_ report: Report) {
        reports.removeAll { $0 == report }
    }
}

/// What this iPhone must tell Quai Home, kept in the Keychain until Quai Home got it, where the app
/// and its App Intents extension both read it. A report is first written there, then sent; one
/// that doesn't get through (no network, Quai Home restarting, iOS suspending the app) is sent
/// again whenever the app runs: at launch, each time it comes to the front, and at a background
/// refresh, asked again later and later while it keeps failing.
@MainActor
enum PendingReports {
    static let refreshIdentifier = "com.mathieuletyrant.quai.reports"
    private static let queueKey = "pendingReports"
    private static let failuresKey = "pendingReportsFailures"
    private static var flushing = false

    private static var queue: ReportQueue {
        get {
            // Up to 3.7.1, in UserDefaults, as JSON data.
            KeychainStore().read(queueKey, movingFrom: .standard) { defaults in
                defaults.data(forKey: queueKey).map { String(decoding: $0, as: UTF8.self) }
            }
            .flatMap { try? JSONDecoder().decode(ReportQueue.self, from: Data($0.utf8)) } ?? ReportQueue()
        }
        set {
            guard let data = try? JSONEncoder().encode(newValue) else { return }
            Keychain.write(String(decoding: data, as: UTF8.self), for: queueKey)
        }
    }

    static func report(_ report: Report) async {
        queue.add(report)
        await flush()
    }

    /// Sends what is pending, in order; true once nothing is left. A flush already running takes
    /// what is added meanwhile.
    @discardableResult
    static func flush() async -> Bool {
        guard !flushing else { return false }
        flushing = true
        defer { flushing = false }
        while let report = queue.next {
            guard await BackgroundCall.send({ client in try await report.send(with: client) }) else {
                scheduleRefresh()
                return false
            }
            queue.delivered(report)
        }
        UserDefaults.standard.removeObject(forKey: failuresKey)
        return true
    }

    /// Unpaired: nothing pending is for the next server.
    static func clear() {
        Keychain.delete(queueKey)
        UserDefaults.standard.removeObject(forKey: queueKey)
        UserDefaults.standard.removeObject(forKey: failuresKey)
        #if !INTENTS_EXTENSION
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: refreshIdentifier)
        #endif
    }

    /// The app asks iOS for a refresh; the extension can't, and leaves what failed to the app.
    private static func scheduleRefresh() {
        #if !INTENTS_EXTENSION
        let failures = UserDefaults.standard.integer(forKey: failuresKey) + 1
        UserDefaults.standard.set(failures, forKey: failuresKey)
        let request = BGAppRefreshTaskRequest(identifier: refreshIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: refreshDelay(afterFailures: failures))
        try? BGTaskScheduler.shared.submit(request)
        #endif
    }

    /// 15 minutes after the first failure, doubling each time, at most 4 hours.
    nonisolated static func refreshDelay(afterFailures failures: Int) -> TimeInterval {
        min(15 * 60 * pow(2, Double(max(failures, 1) - 1)), 4 * 3600)
    }
}
