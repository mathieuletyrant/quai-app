import Foundation
import Testing
@testable import Quai

struct LogFileTests {
    private let date = Date(timeIntervalSince1970: 1_796_320_800)

    private func emptyDirectory() -> URL {
        FileManager.default.temporaryDirectory.appending(path: "log-\(UUID().uuidString)")
    }

    @Test func aLineSaysWhenItsLevelAndWhatItIsAbout() {
        #expect(LogFile.line(.error, .connection, "GET /api/library failed", at: date)
            == "2026-12-03T18:00:00.000Z [error] connection: GET /api/library failed")
    }

    @Test func keepsTheLinesInOrderAcrossLaunches() {
        let directory = emptyDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        #expect(LogFile(directory: directory).text().isEmpty)
        LogFile(directory: directory).append("first")
        LogFile(directory: directory).append("second")
        #expect(LogFile(directory: directory).text() == "first\nsecond\n")
    }

    @Test func dropsTheOldestLinesPastTwoFilesOfItsLimit() {
        let directory = emptyDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = LogFile(directory: directory, limit: 12)
        for line in ["line 1", "line 2", "line 3", "line 4"] {
            file.append(line)
        }
        // Each file holds one line of 7 bytes: the newer two are kept.
        #expect(file.text() == "line 3\nline 4\n")
    }
}

struct RequestLogTests {
    @Test func saysTheRouteTheAnswerAndTheTime() {
        #expect(RequestLogMiddleware.answered("GET /api/library", status: 200, after: .milliseconds(120))
            == "GET /api/library 200 in 120 ms")
    }

    @Test func saysWhyACallFailed() {
        let line = RequestLogMiddleware.failed("POST /api/devices", error: ConnectionError.homeOffline, after: .seconds(3))
        #expect(line.hasPrefix("POST /api/devices failed in 3000 ms: "))
        #expect(line.hasSuffix("(homeOffline)"))
    }
}

struct ReportFileTests {
    private let date = Date(timeIntervalSince1970: 1_796_320_800)

    private func parts(_ home: ReportFile.HomePart) -> ReportFile.Parts {
        .init(diagnostics: "Quai app 3.42.0 (1) on iOS 27.2", appLog: "", systemLog: [], crashes: [], home: home)
    }

    @Test func saysEachPartUnderItsHeadingAndWhatIsEmpty() {
        let text = ReportFile.text(parts(.notPaired))
        #expect(text.hasPrefix("Quai report\n\nQuai app 3.42.0 (1) on iOS 27.2\n\n## This iPhone's log\nNothing logged yet."))
        #expect(text.contains("## iOS's errors about the app, since it opened\nNone."))
        #expect(text.contains("## Crashes and hangs iOS reported\nNone."))
        #expect(text.hasSuffix("## Quai Home\nThis iPhone isn't paired.\n"))
    }

    @Test func saysWhyQuaiHomeHasNoPart() {
        #expect(ReportFile.homeText(.failed("Quai Home isn't connected to Quai Cloud."))
            == "## Quai Home\nIts logs couldn't be read: Quai Home isn't connected to Quai Cloud.")
    }

    @Test func carriesQuaiHomesLogsAndJournal() {
        let at = date.timeIntervalSince1970 * 1000
        let report = Components.Schemas.HomeReport(
            version: "3.42.0",
            uptimeSeconds: 90.5,
            logs: [.init(at: at, level: "Warn", text: "Radarr: no answer\n    at call (Calls.ts:12)")],
            journal: [
                JournalEntry(
                    id: "1",
                    at: at,
                    level: .info,
                    source: .radarr,
                    kind: "media.grabbed",
                    text: "Radarr grabbed Dune",
                    metadata: [.init(label: "Indexer", value: "C411")]
                ),
            ]
        )
        #expect(ReportFile.homeText(.read(report)) == """
        ## Quai Home
        Quai Home 3.42.0, up for 90 s

        ## Quai Home's log
        2026-12-03T18:00:00.000Z [Warn] Radarr: no answer
            at call (Calls.ts:12)

        ## Quai Home's journal, newest first
        2026-12-03T18:00:00.000Z [info] radarr media.grabbed: Radarr grabbed Dune · Indexer: C411
        """)
        let empty = Components.Schemas.HomeReport(version: "3.42.0", uptimeSeconds: 0, logs: [], journal: [])
        #expect(ReportFile.homeText(.read(empty)).contains("Nothing logged since it started."))
    }

    @Test func takesOutTheDeviceToken() {
        #expect(ReportFile.redacted("token abcd.efgh twice abcd.efgh", secrets: ["abcd.efgh"]) == "token <redacted> twice <redacted>")
        // Too short to be a token: it would take out parts of words.
        #expect(ReportFile.redacted("a cat", secrets: ["cat", ""]) == "a cat")
    }

    @Test func isNamedForWhenItWasMade() throws {
        let paris = try #require(TimeZone(identifier: "Europe/Paris"))
        #expect(ReportFile.fileName(at: date, in: paris) == "Quai report 2026-12-03 19.00.txt")
    }

    @Test func indentsACrashReportsJSON() {
        #expect(CrashReports.pretty(Data(#"{"b":1,"a":[2]}"#.utf8)) == "{\n  \"a\" : [\n    2\n  ],\n  \"b\" : 1\n}")
        #expect(CrashReports.pretty(Data("not json".utf8)) == "not json")
    }
}
