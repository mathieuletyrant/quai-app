import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// A call left unanswered asks whether the server is still there.
struct SilentServerTests {
    private struct Slow: ClientTransport {
        let answersAfter: Duration

        func send(_: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID _: String) async throws -> (HTTPResponse, HTTPBody?) {
            try await Task.sleep(for: answersAfter)
            return (HTTPResponse(status: .ok), nil)
        }
    }

    private func answer(after: Duration, isThere: Bool) async throws -> Int {
        let transport = SilentServerTransport(base: Slow(answersAfter: after), patience: .milliseconds(50)) { isThere }
        let request = HTTPRequest(method: .get, scheme: "http", authority: "quai", path: "/")
        let url = try #require(URL(string: "http://quai"))
        return try await transport.send(request, body: nil, baseURL: url, operationID: "test").0.status.code
    }

    @Test func aQuickAnswerIsTaken() async throws {
        #expect(try await answer(after: .zero, isThere: false) == 200)
    }

    @Test func aSlowOneIsWaitedForWhileTheServerIsThere() async throws {
        #expect(try await answer(after: .milliseconds(300), isThere: true) == 200)
    }

    @Test func aServerGoneIsAConnectionFailureLongBeforeTheTimeout() async throws {
        let error = await #expect(throws: URLError.self) { try await answer(after: .seconds(60), isThere: false) }
        #expect(error?.isConnectionFailure == true)
    }
}
