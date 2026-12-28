import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// What a pull on the Home asks its home.
@MainActor struct HomePullTests {
    /// A Quai Home that notes how the trackers and the services were asked for; nothing else is answered.
    private final class Home: ClientTransport, @unchecked Sendable {
        private static let answers = ["getTrackers": #"{"period":"7d","trackers":[]}"#, "getServices": #"{"items":[]}"#]
        private let lock = NSLock()
        private var asked: [String: [String]] = [:]

        /// Whether each request of this operation, in order, was a pull's.
        func pulls(_ operationID: String) -> [Bool] {
            lock.withLock { asked[operationID] ?? [] }.map { $0.contains("read=now") }
        }

        func send(_ request: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            guard let answer = Self.answers[operationID] else { return (HTTPResponse(status: .notFound), nil) }
            lock.withLock { asked[operationID, default: []].append(request.path ?? "") }
            return (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]), HTTPBody(answer))
        }
    }

    /// Prowlarr's answers are kept a minute: an indexer that works again stayed red on its tiles through a pull.
    @Test func thePullReadsTheTrackersAndTheServicesAnewAndAnOpeningDoesNot() async throws {
        let home = Home()
        let session = try ServerSession(token: "iphone", urls: [#require(URL(string: "http://quai"))])
        let connection = Connection(
            session: session,
            client: Client(serverURL: session.urls[0], transport: home),
            lastReadRoot: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        )
        await connection.reload(.home)
        #expect(home.pulls("getTrackers") == [false])
        #expect(home.pulls("getServices") == [false])
        await connection.reload(.home, now: true)
        #expect(home.pulls("getTrackers") == [false, true])
        #expect(home.pulls("getServices") == [false, true])
        #expect(connection.trackersTile != nil)
        #expect(connection.services != nil)
    }
}
