import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// The demo home in the app: it answers from its recording, with no server to reach.
struct DemoHomeTests {
    /// 25 December 2026 at midnight UTC: when these recordings were made.
    private static let recordedAt = 1_798_156_800.0
    private static let day = 86_400.0

    private func transport(
        _ answers: [String: String] = [:],
        quiet: Set<String> = [],
        kept: Set<String> = [],
        now: Double = recordedAt,
        posters: URL? = nil
    ) -> DemoTransport {
        let recording = DemoRecording(
            recordedAt: Self.recordedAt,
            quiet: quiet,
            kept: kept,
            answers: answers.mapValues { .init(status: 200, body: $0) }
        )
        return DemoTransport(recording: recording, settings: DemoSettings(), posters: posters) { Date(timeIntervalSince1970: now) }
    }

    /// What the demo home answers: its status, and its body as text.
    private func ask(
        _ transport: DemoTransport,
        _ path: String,
        _ method: HTTPRequest.Method = .get,
        saving body: String? = nil
    ) async throws -> (status: Int, body: String) {
        let request = HTTPRequest(method: method, scheme: "https", authority: "demo.quai.stream", path: path)
        let url = try #require(DemoHome.addresses.first)
        let (response, answered) = try await transport.send(request, body: body.map { HTTPBody($0) }, baseURL: url, operationID: "test")
        guard let answered else { return (response.status.code, "") }
        return try await (response.status.code, String(decoding: Data(collecting: answered, upTo: 1024 * 1024), as: UTF8.self))
    }

    // MARK: Reads

    @Test func aReadIsAnsweredAsRecorded() async throws {
        let home = transport(["GET /api/requests": #"{"items":[]}"#])
        let answer = try await ask(home, "/api/requests")
        #expect(answer.status == 200)
        #expect(answer.body == #"{"items":[]}"#)
    }

    @Test func aRecordedRefusalIsAnsweredWithItsStatus() async throws {
        let refusal = DemoRecording.Answer(status: 400, body: #"{"_tag":"NothingToSearch"}"#)
        let recording = DemoRecording(recordedAt: Self.recordedAt, answers: ["GET /api/library/movie:57/releases": refusal])
        let home = DemoTransport(recording: recording, settings: DemoSettings())
        #expect(try await ask(home, "/api/library/movie:57/releases").status == 400)
    }

    @Test func aQueryReadsItsOwnAnswerWhateverItsOrderElseThePlainOne() async throws {
        let home = transport([
            "GET /api/storage": #"{"period":"30d"}"#,
            "GET /api/storage?marks=withFreeUpSpace&period=7d": #"{"period":"7d"}"#,
        ])
        #expect(try await ask(home, "/api/storage?period=7d&marks=withFreeUpSpace").body == #"{"period":"7d"}"#)
        // A query the recorder didn't ask: the library's version, the Search's words.
        #expect(try await ask(home, "/api/storage?period=1y").body == #"{"period":"30d"}"#)
    }

    @Test func anIdIsFoundHoweverThePathWritesIt() async throws {
        let home = transport(["GET /api/library/movie:48": #"{"id":"movie:48"}"#])
        #expect(try await ask(home, "/api/library/movie%3A48").status == 200)
        #expect(try await ask(home, "/api/library/movie:48").status == 200)
    }

    @Test func aReadNeverRecordedIsNotFound() async throws {
        let answer = try await ask(transport(), "/api/library/movie:999")
        #expect(answer.status == 404)
        #expect(ConnectionError(status: answer.status, body: Data(answer.body.utf8)) == .gone)
    }

    // MARK: Dates and posters

    private struct Dated: Decodable {
        let at: Int
        let readAt: Int
        let airsAt: Int
        let releaseDay: String
        let sizeBytes: Int
    }

    private static let dated = """
    {"at":{"$moved":"now","seconds":1798156200},"readAt":{"$moved":"now","milliseconds":1798156200000},\
    "airsAt":{"$moved":"day","seconds":1798243200},"releaseDay":{"$moved":"day","date":"2026-12-30"},\
    "sizeBytes":1800360124416}
    """

    private func dated(now: Double) async throws -> Dated {
        let answer = try await ask(transport(["GET /api/upcoming": Self.dated], now: now), "/api/upcoming")
        return try JSONDecoder().decode(Dated.self, from: Data(answer.body.utf8))
    }

    @Test func theDatesAreAsRecordedOnTheDayOfTheRecording() async throws {
        let read = try await dated(now: Self.recordedAt)
        #expect(read.at == 1_798_156_200)
        #expect(read.airsAt == 1_798_243_200)
        #expect(read.releaseDay == "2026-12-30")
    }

    @Test func twoDaysAndThreeHoursLaterTheDatesMovedWithTheClockOrWithTheDay() async throws {
        let read = try await dated(now: Self.recordedAt + 2 * Self.day + 3 * 3600)
        // Ten minutes before the recording: still ten minutes ago.
        #expect(read.at == 1_798_156_200 + 2 * 86_400 + 3 * 3600)
        #expect(read.readAt == (1_798_156_200 + 2 * 86_400 + 3 * 3600) * 1000)
        // Tomorrow at midnight: still tomorrow at midnight, not at three.
        #expect(read.airsAt == 1_798_243_200 + 2 * 86_400)
        #expect(read.releaseDay == "2027-01-01")
        // As large as a date, and not one: the recorder didn't mark it.
        #expect(read.sizeBytes == 1_800_360_124_416)
    }

    @Test func aPosterOfTheSiteIsReadFromTheBundleWhenItIsThere() async throws {
        let posters = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: posters, withIntermediateDirectories: true)
        try Data().write(to: posters.appending(path: "sintel.jpg"))
        let body = #"{"here":"https://quai.stream/posters/sintel.jpg","missing":"https://quai.stream/posters/spring.jpg"}"#
        let answer = try await ask(transport(["GET /api/library": body], posters: posters), "/api/library")
        let read = try JSONDecoder().decode([String: String].self, from: Data(answer.body.utf8))
        #expect(read["here"].flatMap(URL.init(string:))?.isFileURL == true)
        #expect(read["here"]?.hasSuffix("/sintel.jpg") == true)
        #expect(read["missing"] == "https://quai.stream/posters/spring.jpg")
    }

    // MARK: Writes

    @Test func theAppsOwnHousekeepingIsAnsweredDone() async throws {
        let home = transport(quiet: ["PATCH /api/devices/me"])
        let answer = try await ask(home, "/api/devices/me", .patch, saving: #"{"quiet":true}"#)
        #expect(answer.status == 204)
    }

    @Test func aSettingSavedIsAnsweredBackAndReadAgain() async throws {
        let path = "/api/devices/me/preferences"
        let home = transport(["GET \(path)": #"{"fixes":[]}"#, "GET /api/fixes/settings": #"{"ratio":1}"#], kept: [path, "/api/fixes/settings"])
        // Nothing saved yet: the recorded one.
        #expect(try await ask(home, path).body == #"{"fixes":[]}"#)
        let saved = try await ask(home, path, .put, saving: #"{"fixes":["noSource"]}"#)
        #expect(saved.status == 200)
        #expect(saved.body == #"{"fixes":["noSource"]}"#)
        #expect(try await ask(home, path).body == #"{"fixes":["noSource"]}"#)
        // Another setting keeps its own.
        #expect(try await ask(home, "/api/fixes/settings").body == #"{"ratio":1}"#)
    }

    @Test func anyOtherWriteIsRefusedInWords() async throws {
        let home = transport(["GET /api/requests": #"{"items":[]}"#])
        for (method, path) in [(HTTPRequest.Method.post, "/api/requests/12/approve"), (.put, "/api/flows/download"), (.delete, "/api/spotted/3")] {
            let answer = try await ask(home, path, method)
            #expect(answer.status == 403)
            #expect(ConnectionError(status: answer.status, body: Data(answer.body.utf8)) == .refused("Not available in the demo home"))
        }
    }

    // MARK: The home itself

    @Test func onlyTheDemoHomesSessionGetsItsClient() throws {
        #expect(DemoHome.client(for: DemoHome.session) != nil)
        // An iPhone paired with the demo home when it was a server kept its address, a token and a key.
        let before = ServerSession(token: "token", urls: DemoHome.addresses, deviceKey: DeviceKey())
        #expect(DemoHome.client(for: before) != nil)
        let home = try ServerSession(token: "token", urls: [#require(URL(string: PairingLink.hostedCloud))])
        #expect(DemoHome.client(for: home) == nil)
        #expect(DemoHome.client(for: ServerSession(token: "token", urls: [])) == nil)
    }

    /// The recording of this build, read through the app's own client: an answer that no longer
    /// matches the contract fails here, not on a screen.
    @Test func theBundledRecordingAnswersTheAppsReads() async throws {
        let client = try #require(DemoHome.client(for: DemoHome.session)).client
        #expect(try await !client.getLibrary().ok.body.json.items.isEmpty)
        #expect(try await !client.getUpcoming().ok.body.json.items.isEmpty)
        #expect(try await !client.listFixes().ok.body.json.items.isEmpty)
        #expect(try await !client.listRequests().ok.body.json.items.isEmpty)
        #expect(try await !client.listJournal().ok.body.json.entries.isEmpty)
        #expect(try await !client.getStorage().ok.body.json.disks.isEmpty)
        #expect(try await !client.getServices().ok.body.json.items.isEmpty)
        _ = try await client.getPreferences().ok.body.json
        _ = try await client.updateDevice(body: .json(.init(quiet: true))).noContent
        // The client wraps what a middleware throws; the screens read the refusal under it.
        let refusal = await #expect(throws: ClientError.self) {
            _ = try await client.approveRequest(path: .init(id: "12")).noContent
        }
        #expect(refusal?.underlyingError as? ConnectionError == .refused("Not available in the demo home"))
    }
}
