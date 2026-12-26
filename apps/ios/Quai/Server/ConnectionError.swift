import Foundation

/// Why a call to Quai Cloud failed, in one message each. Refusals are read from the answer by
/// `QuaiErrorsMiddleware` only, never route by route.
enum ConnectionError: LocalizedError, Equatable {
    case unreachable
    /// A reverse proxy in front of Quai Cloud refused the request, not Quai.
    case blockedByProxy
    case invalidCode
    /// This iPhone's token is no longer valid: it was removed in the console.
    case removed
    case homeOffline
    /// Quai Cloud refuses this home's Quai Home for its version: what to update, in Quai's words.
    case updateRequired(String)
    case server(Int)
    /// The service (or Quai) refused, in its words.
    case refused(String)
    /// What it acted on went away first (a release came in, a request was decided elsewhere).
    case gone

    var errorDescription: String? {
        switch self {
        case .unreachable: String(localized: "Can't reach the Quai server. Check this iPhone's connection, then try again.")
        case .blockedByProxy: String(localized: "Blocked by your proxy: check the access headers in Settings → Connection.")
        case .homeOffline: String(localized: "Quai Home isn't connected to Quai Cloud. Check that it runs on your server.")
        case let .updateRequired(message): message
        case .invalidCode: String(localized: "This code is unknown, already used or expired. Show a new one in the console.")
        case .removed: String(localized: "This iPhone was removed from the console. Pair it again.")
        case let .server(status): String(localized: "The server answered \(status).")
        case let .refused(message): message
        case .gone: String(localized: "This is already sorted out. Pull to refresh the list.")
        }
    }
}
