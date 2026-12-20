import Foundation
import OSLog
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

    @Test func writesItsFileWithoutTheDeviceTokenAnywhere() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "report-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let url = directory.appending(path: "report.txt")
        let token = "device.token.1234"
        let leaky = ReportFile.Parts(
            diagnostics: "Session \(token)",
            appLog: "GET /api/library?token=\(token) 200",
            systemLog: ["nw: \(token)"],
            crashes: [#"{"token":"\#(token)"}"#],
            home: .failed("401 for \(token)")
        )
        #expect(ReportFile.write(leaky, secrets: [token], to: url))
        let written = try String(contentsOf: url, encoding: .utf8)
        #expect(!written.contains(token))
        #expect(written.components(separatedBy: "<redacted>").count == 6)
    }

    @Test func saysWhenItsFileCouldntBeWritten() {
        let nowhere = FileManager.default.temporaryDirectory.appending(path: "missing-\(UUID().uuidString)/report.txt")
        #expect(!ReportFile.write(parts(.notPaired), secrets: [], to: nowhere))
    }

    @Test func keepsIOSsErrorsAboutTheAppButNotQuaisOwnLines() {
        let entry = { (level: OSLogEntryLog.Level, subsystem: String, message: String) in
            ReportFile.SystemEntry(date: date, level: level, subsystem: subsystem, category: "connection", message: message)
        }
        #expect(ReportFile.systemLines([
            entry(.error, "com.apple.network", "nw_connection failed"),
            entry(.fault, "com.apple.SwiftUI", "cycle"),
            entry(.notice, "com.apple.network", "ready"),
            // Quai's own lines are already in the app's log.
            entry(.error, AppLog.subsystem, "twice"),
        ]) == [
            "2026-12-03T18:00:00.000Z [error] com.apple.network connection: nw_connection failed",
            "2026-12-03T18:00:00.000Z [fault] com.apple.SwiftUI connection: cycle",
        ])
    }

    @Test func saysALineIOSRepeatsOnceWithHowManyTimes() {
        let line = { (seconds: Double, message: String) in
            ReportFile.SystemEntry(
                date: date.addingTimeInterval(seconds), level: .error, subsystem: "com.apple.UIKit", category: "UIKBRenderingLog", message: message
            )
        }
        let lines = ReportFile.systemLines([line(0, "currentHeight"), line(1, "currentHandBias"), line(2, "currentHeight"), line(3, "currentHeight")])
        #expect(lines == [
            "2026-12-03T18:00:00.000Z [error] com.apple.UIKit UIKBRenderingLog: currentHeight (3 times)",
            "2026-12-03T18:00:01.000Z [error] com.apple.UIKit UIKBRenderingLog: currentHandBias",
        ])
        #expect(ReportFile.systemLines([line(0, "a"), line(1, "b"), line(2, "c")], limit: 2).count == 2)
    }

    @Test func leavesOneBlankLineAfterTheAppsLog() {
        var withLog = parts(.notPaired)
        withLog.appLog = "line 1\nline 2\n"
        #expect(ReportFile.text(withLog).contains("## This iPhone's log\nline 1\nline 2\n\n## iOS's errors"))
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

struct CrashFilesTests {
    @Test func keepsOnlyTheNewestPastItsLimit() {
        let directory = FileManager.default.temporaryDirectory.appending(path: "crashes-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        let files = CrashFiles(directory: directory, limit: 3)
        #expect(files.all().isEmpty)
        // Saved out of order: kept by when each ended.
        for ended in [1, 5, 2, 4, 3] {
            files.save(Data(#"{"ended":\#(ended)}"#.utf8), endedAt: Date(timeIntervalSince1970: 1_796_320_800 + Double(ended)))
        }
        #expect(files.all() == ["{\n  \"ended\" : 3\n}", "{\n  \"ended\" : 4\n}", "{\n  \"ended\" : 5\n}"])
    }
}

struct SharedReportTests {
    /// The file when it was written; the diagnostics alone, as text, when the iPhone's disk was full.
    @Test func sharesTheFileElseTheDiagnostics() {
        let url = URL(fileURLWithPath: "/tmp/quai-report.txt")
        #expect(SharedReport.file(url).item as? URL == url)
        #expect(SharedReport.text("Quai app 3.43.0").item as? String == "Quai app 3.43.0")
        #expect(SharedReport.file(url).id != SharedReport.text(url.absoluteString + " ").id)
    }
}
