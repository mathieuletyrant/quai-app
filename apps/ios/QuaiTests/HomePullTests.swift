import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// What a pull on the Home asks its home.
@MainActor struct HomePullTests {
    /// A Quai Home that notes how the trackers were asked for; nothing else is answered.
    private final class Home: ClientTransport, @unchecked Sendable {
        private let lock = NSLock()
        private var asked: [String] = []
        var trackersAsked: [String] { lock.withLock { asked } }

        func send(_ request: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            guard operationID == "getTrackers" else { return (HTTPResponse(status: .notFound), nil) }
            lock.withLock { asked.append(request.path ?? "") }
            return (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]), HTTPBody(#"{"period":"7d","trackers":[]}"#))
        }
    }

    /// Prowlarr's answers are kept a minute: an indexer that works again stayed red on the tile through a pull.
    @Test func thePullReadsTheTrackersAnewAndAnOpeningDoesNot() async throws {
        let home = Home()
        let session = try ServerSession(token: "iphone", urls: [#require(URL(string: "http://quai"))])
        let connection = Connection(
            session: session,
            client: Client(serverURL: session.urls[0], transport: home),
            lastReadRoot: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        )
        await connection.reload(.home)
        #expect(home.trackersAsked.count == 1)
        #expect(home.trackersAsked.first?.contains("read=now") == false)
        await connection.reload(.home, now: true)
        #expect(home.trackersAsked.count == 2)
        #expect(home.trackersAsked.last?.contains("read=now") == true)
        #expect(connection.trackersTile != nil)
    }
}
