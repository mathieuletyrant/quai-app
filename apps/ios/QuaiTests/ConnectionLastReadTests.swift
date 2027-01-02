import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// What a connection shows at launch of what an earlier one read, and what it writes for the next.
@MainActor struct ConnectionLastReadTests {
    /// A Quai Home that answers the library, Upcoming and the services.
    private final class Home: ClientTransport, @unchecked Sendable {
        var version = "1"

        func send(_: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            let json = switch operationID {
            case "getLibrary": #"{"items":[],"unavailable":[],"version":"\#(version)"}"#
            case "getUpcoming": #"{"timeZone":"Europe/Paris","items":[],"unavailable":[],"homeOutdated":false}"#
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

    private var file: URL { LastRead.of(token: session.token, in: root).directory.appending(path: "library.json") }

    @Test func theLibraryIsShownAtTheNextLaunchAndNotYetRead() async {
        let first = launch()
        await first.loadLibrary()
        #expect(first.isRead(\.library))
        written()

        let next = launch()
        #expect(next.library == nil)
        await next.showLastRead()
        #expect(next.library?.version == "1")
        #expect(!next.isRead(\.library))

        await next.loadLibrary()
        #expect(next.isRead(\.library))
    }

    @Test func nothingElseIsShownFromAnEarlierLaunch() async {
        let first = launch()
        await first.loadServices()
        await first.loadUpcoming()
        #expect(first.services != nil)
        #expect(first.upcoming != nil)
        written()

        let next = launch()
        await next.showLastRead()
        #expect(next.services == nil)
        #expect(next.upcoming == nil)
        #expect(!next.isRead(\.upcoming))
    }

    @Test func anAnswerTheFileAlreadyHoldsIsNotWrittenAgainAndAnotherIs() async throws {
        let first = launch()
        await first.loadLibrary()
        written()
        try FileManager.default.removeItem(at: file)

        await first.loadLibrary()
        written()
        #expect(!FileManager.default.fileExists(atPath: file.path()))

        home.version = "2"
        await first.loadLibrary()
        written()
        #expect(LastRead.of(token: session.token, in: root).read(Components.Schemas.Library.self, named: "library")?.version == "2")
    }

    @Test func theNextLaunchComparesWithItsFileNotWithNothing() async throws {
        let first = launch()
        await first.loadLibrary()
        written()

        let next = launch()
        await next.showLastRead()
        try FileManager.default.removeItem(at: file)
        await next.loadLibrary()
        written()
        #expect(!FileManager.default.fileExists(atPath: file.path()))
    }

    @Test func historyThatArrivesAfterLeavingTheHomeIsNotShown() async {
        let connection = launch()
        await connection.read(\.jobHistory) { _ in
            connection.disconnect()
            return .init(clients: [.init(instance: .init(id: "sabnzbd", name: "News"), jobs: [])])
        }
        #expect(connection.jobHistory == nil)
        #expect(!connection.isRead(\.jobHistory))
    }

    @Test func leavingTheHomeRemovesWhatWasKept() async {
        let first = launch()
        await first.loadLibrary()
        written()
        #expect(FileManager.default.fileExists(atPath: file.path()))

        first.disconnect()
        written()
        #expect(!FileManager.default.fileExists(atPath: file.path()))
        #expect(first.library == nil)
        #expect(!first.isRead(\.library))
    }
}
