import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

@MainActor struct JobPriorityTests {
    private var job: Torrent {
        Torrent(hash: "2", name: "Winter Sun", client: .nzbget, instance: .init(id: "nzbget-2", name: "News"), state: .downloading, progress: 0, sizeBytes: 1000, down: 0, up: 0, ratio: 0, removable: true, jobStage: .queued, priority: .init(current: .normal, choices: [.veryHigh, .high, .normal, .low, .veryLow]))
    }

    @Test func priorityFollowsTheJobThroughSearchAndScopeWithoutChangingSwipes() throws {
        var second = job
        second.priority?.current = .veryHigh
        var first = job
        first.instance = .init(id: "nzbget", name: "First")
        let client = ServiceState(service: .nzbget, instance: second.instance, answers: true)
        let both = [first, second]
        let shown = both.of(client).shown(.all, search: "winter", by: .name)
        #expect(shown == [second])
        #expect(both.of(nil).count == 2)
        #expect(!first.detail(namesClient: true).contains("priority"))
        #expect(second.detail(namesClient: true).contains("Very high priority"))
        #expect(second.actions(swiped: .leading) == [.pause])
        #expect(second.actions(swiped: .trailing) == [.remove])
        #expect(second.changingPriority(to: .veryHigh) == nil)
        let change = try #require(second.changingPriority(to: .low))
        #expect(change.job.instance == "nzbget-2")
        #expect(change.job.hash == "2")
        #expect(change.from == .veryHigh)
        #expect(change.to == .low)
    }

    @Test func onlyChoicesOfferedForThisJobCanBeSent() {
        var item = job
        item.priority?.choices = [.high, .normal, .low]
        #expect(item.changingPriority(to: .veryLow) == nil)
        #expect(item.changingPriority(to: .high) != nil)
        item.jobStage = .unpacking
        #expect(item.jobPriority == nil)
        #expect(item.actions.isEmpty)
        item.jobStage = nil
        item.client = .qbittorrent
        #expect(item.jobPriority == nil)
        item = job
        item.instance = nil
        #expect(item.jobPriority == nil)
        item = job
        item.priority = nil
        #expect(item.jobPriority == nil)
        #expect(item.actions == [.pause, .remove])
    }

    private actor Home: ClientTransport {
        var requests: [String] = []
        let refused: Bool

        init(refused: Bool) { self.refused = refused }

        func send(_ request: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            requests.append(operationID)
            if operationID == "setJobPriority" {
                return (HTTPResponse(status: refused ? .notFound : .noContent), nil)
            }
            return (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]), HTTPBody(#"{"torrents":[],"unavailable":[]}"#))
        }
    }

    @Test(arguments: [false, true]) func oneWriteThenAFreshQueueEvenWhenTheJobHasGone(refused: Bool) async throws {
        let home = Home(refused: refused)
        let url = try #require(URL(string: "http://quai"))
        let connection = Connection(session: ServerSession(token: "iphone", urls: [url]), client: Client(serverURL: url, transport: home), lastReadRoot: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
        connection.torrents = .init(torrents: [job], unavailable: [])
        let change = try #require(job.changingPriority(to: .high))
        do {
            try await connection.setJobPriority(change)
            #expect(!refused)
        } catch {
            #expect(refused)
        }
        #expect(await home.requests == ["setJobPriority", "listTorrents"])
        #expect(connection.torrents?.torrents.isEmpty == true)
    }
}
