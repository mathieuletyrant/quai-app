import Foundation
import HTTPTypes
import OpenAPIRuntime
import os

/// The demo home's side of every call: where a session's client has `URLSessionTransport` to reach
/// a server, the demo home's has this, which answers from the recording. The screens don't know.
///
/// - A read is answered as recorded, its dates moved to today (`DemoDay`).
/// - A setting saved is kept and read back (`DemoSettings`).
/// - The app's own housekeeping is answered "done".
/// - Any other write is refused: "Not available in the demo home".
struct DemoTransport: ClientTransport {
    let recording: DemoRecording
    let settings: DemoSettings
    /// The folder of the bundle's posters.
    var posters: URL?
    var now: @Sendable () -> Date = { .now }

    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL _: URL,
        operationID _: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        let asked = DemoRequest(request)
        if recording.quiet.contains(asked.plain) { return (HTTPResponse(status: .noContent), nil) }
        if recording.kept.contains(asked.path), let kept = try await keptSetting(asked, saving: body) { return kept }
        guard asked.isRead else { return Self.refused }
        // The query as asked, else the path alone: a query the recorder didn't ask reads the plain answer.
        guard let answer = recording.answers[asked.exact] ?? recording.answers[asked.plain] else { return Self.notRecorded }
        let day = DemoDay(recordedAt: recording.recordedAt, now: now().timeIntervalSince1970, posters: posters)
        return Self.json(answer.status, answer.body.map(day.today))
    }

    /// A setting saved is answered back as it was sent, and read again after it. None while nothing
    /// was saved there: the read is the recorded one.
    private func keptSetting(_ asked: DemoRequest, saving body: HTTPBody?) async throws -> (HTTPResponse, HTTPBody?)? {
        if asked.isSave, let body {
            let saved = try await Data(collecting: body, upTo: Self.largestSetting)
            settings.keep(saved, at: asked.path)
            return Self.json(200, saved)
        }
        guard asked.isRead, let saved = settings.kept(at: asked.path) else { return nil }
        return Self.json(200, saved)
    }

    private static let largestSetting = 1024 * 1024

    private static func json(_ status: Int, _ body: Data?) -> (HTTPResponse, HTTPBody?) {
        (HTTPResponse(status: .init(code: status), headerFields: [.contentType: "application/json"]), body.map { HTTPBody($0) })
    }

    /// Quai's error answers, as `QuaiErrorsMiddleware` reads them: the message is what the screen says.
    private static var refused: (HTTPResponse, HTTPBody?) {
        json(403, Data(#"{"_tag":"NotInTheDemoHome","message":"Not available in the demo home"}"#.utf8))
    }

    private static var notRecorded: (HTTPResponse, HTTPBody?) { json(404, Data(#"{"_tag":"NotFound"}"#.utf8)) }
}

/// A request as the recording names it.
struct DemoRequest {
    let method: HTTPRequest.Method
    /// The path without its query, ids as they are written (`/api/library/movie:48`).
    let path: String
    /// `name=value` for each item of the query, sorted by name.
    let query: [String]

    init(_ request: HTTPRequest) {
        let asked = URLComponents(string: request.path ?? "/")
        method = request.method
        path = asked?.path ?? "/"
        query = (asked?.queryItems ?? []).sorted { $0.name < $1.name }.map { "\($0.name)=\($0.value ?? "")" }
    }

    var isRead: Bool { method == .get }
    var isSave: Bool { method == .put }
    /// `GET /api/storage`
    var plain: String { "\(method.rawValue) \(path)" }
    /// `GET /api/storage?marks=withFreeUpSpace&period=7d`
    var exact: String { query.isEmpty ? plain : "\(plain)?\(query.joined(separator: "&"))" }
}

/// The settings saved in the demo home, by their path: this iPhone's preferences (the Home's tiles),
/// the fixes' and the alerts' settings. In memory: they start over when the app restarts.
final class DemoSettings: Sendable {
    private let saved = OSAllocatedUnfairLock<[String: Data]>(initialState: [:])

    func keep(_ setting: Data, at path: String) {
        saved.withLock { $0[path] = setting }
    }

    func kept(at path: String) -> Data? {
        saved.withLock { $0[path] }
    }
}
