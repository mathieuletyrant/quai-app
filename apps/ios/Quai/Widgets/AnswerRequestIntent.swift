import AppIntents
import WidgetKit

/// Approve or Decline tapped on the Requests Widget. iOS runs it in the Widgets' extension, without opening the app,
/// then draws the Widget again. Decline acts at once, as on the Live Activity: a Widget can't ask to confirm.
struct AnswerRequestIntent: AppIntent {
    static let title: LocalizedStringResource = "Answer a request"
    static let isDiscoverable = false
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    @Parameter(title: "Request") var request: Int
    @Parameter(title: "Approve") var approves: Bool

    init() {}

    init(request: Int, approves: Bool) {
        self.request = request
        self.approves = approves
    }

    func perform() async throws -> some IntentResult {
        if let session = ServerSession.stored() {
            await Self.answer(request, approves: approves, session: session)
        }
        return .result()
    }

    /// iOS reads again the Widget whose button was tapped, and no other: another Requests Widget and the counts are asked for.
    static func answer(
        _ request: Int,
        approves: Bool,
        session: ServerSession,
        kept: KeptAnswers = .shared,
        connect: @escaping @Sendable (ServerSession) async throws -> Client = { try await $0.connect().client },
        reload: (String) -> Void = { WidgetCenter.shared.reloadTimelines(ofKind: $0) }
    ) async {
        let id = String(request)
        do {
            try await WidgetReader.answer {
                let client = try await connect(session)
                if approves {
                    _ = try await client.approveRequest(path: .init(id: id)).noContent
                } else {
                    _ = try await client.declineRequest(path: .init(id: id)).noContent
                }
            }
            kept.drop(request: request, for: session)
        } catch where error.quaiError as? ConnectionError == .gone {
            // Decided elsewhere first: nothing left to answer.
            kept.drop(request: request, for: session)
        } catch {
            // The Widget is read again, and still shows the request: the button did nothing.
            AppLog.error("Request \(id) not answered from its Widget: \(error.quaiMessage)", .connection)
        }
        for kind in [HomeWidgetKind.requests, HomeWidgetKind.counts] {
            reload(kind)
        }
    }
}

extension KeptAnswers {
    /// A request answered leaves the kept list, so a home that goes silent right after doesn't bring it back.
    func drop(request: Int, for session: ServerSession) {
        typealias Requests = Components.Schemas.MediaRequests
        guard let kept: KeptAnswer<Requests> = answer(Requests.name, for: session) else { return }
        keep(kept.answer.without(request), as: Requests.name, for: session, at: kept.readAt)
    }
}
