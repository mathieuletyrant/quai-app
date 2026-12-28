import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// What a connection shows at launch of what an earlier one read, and what it writes for the next.
@MainActor struct ConnectionLastReadTests {
    /// A Quai Home that answers Upcoming and the services, and counts what it was asked.
    private final class Home: ClientTransport, @unchecked Sendable {
        var timeZone = "Europe/Paris"

        func send(_: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            let json = switch operationID {
            case "getUpcoming": #"{"timeZone":"\#(timeZone)","items":[],"unavailable":[],"homeOutdated":false}"#
            case "getServices": #"{"items":[]}"#
            default: "{}"
            }
            return (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]), HTTPBody(json))
        }
    }

    private let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    private let home = Home()
    private let session = ServerSession(token: "julie", urls: [URL(string: "http://quai")!])

    /// A launch: a connection of its own on the same pairing and the same folder.
    private func launch() -> Connection {
        Connection(session: session, client: Client(serverURL: session.urls[0], transport: home), lastReadRoot: root)
    }

    /// Once the writes on their way have landed.
    private func written() { LastRead.writes.sync {} }

    private var file: URL { LastRead.of(token: session.token, in: root).directory.appending(path: "upcoming.json") }

    @Test func whatHardlyMovesIsShownAtTheNextLaunchAndNotYetRead() async {
        let first = launch()
        await first.loadUpcoming()
        #expect(first.isRead(\.upcoming))
        written()

        let next = launch()
        #expect(next.upcoming == nil)
        await next.showLastRead()
        #expect(next.upcoming?.timeZone == "Europe/Paris")
        #expect(!next.isRead(\.upcoming))

        await next.loadUpcoming()
        #expect(next.isRead(\.upcoming))
    }

    @Test func aStateIsNeverShownFromAnEarlierLaunch() async {
        let first = launch()
        await first.loadServices()
        #expect(first.services != nil)
        written()

        let next = launch()
        await next.showLastRead()
        #expect(next.services == nil)
        #expect(!next.isRead(\.services))
    }

    @Test func anAnswerTheFileAlreadyHoldsIsNotWrittenAgainAndAnotherIs() async throws {
        let first = launch()
        await first.loadUpcoming()
        written()
        try FileManager.default.removeItem(at: file)

        await first.loadUpcoming()
        written()
        #expect(!FileManager.default.fileExists(atPath: file.path()))

        home.timeZone = "Europe/London"
        await first.loadUpcoming()
        written()
        #expect(LastRead.of(token: session.token, in: root).read(Components.Schemas.Upcoming.self, named: "upcoming")?.timeZone == "Europe/London")
    }

    @Test func theNextLaunchComparesWithItsFileNotWithNothing() async throws {
        let first = launch()
        await first.loadUpcoming()
        written()

        let next = launch()
        await next.showLastRead()
        try FileManager.default.removeItem(at: file)
        await next.loadUpcoming()
        written()
        #expect(!FileManager.default.fileExists(atPath: file.path()))
    }

    @Test func leavingTheHomeRemovesWhatWasKept() async {
        let first = launch()
        await first.loadUpcoming()
        written()
        #expect(FileManager.default.fileExists(atPath: file.path()))

        first.disconnect()
        written()
        #expect(!FileManager.default.fileExists(atPath: file.path()))
        #expect(first.upcoming == nil)
        #expect(!first.isRead(\.upcoming))
    }
}
