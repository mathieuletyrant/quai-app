import Foundation
import OSLog

/// The report a user shares when something goes wrong: one text file with the diagnostics, this
/// iPhone's log, iOS's errors about the app, the crashes iOS told the app about, and Quai Home's
/// logs and journal. Made on the iPhone when asked, it goes only where the user shares it.
enum ReportFile {
    /// Quai Home's part, or why there is none.
    enum HomePart: Sendable {
        case notPaired
        case failed(String)
        case read(Components.Schemas.HomeReport)
    }

    struct Parts: Sendable {
        var diagnostics: String
        var appLog: String
        var systemLog: [String]
        var crashes: [String]
        var home: HomePart
    }

    /// The whole report: each part under its heading, an empty one said so.
    static func text(_ parts: Parts) -> String {
        [
            "Quai report",
            parts.diagnostics,
            section("This iPhone's log", parts.appLog.isEmpty ? "Nothing logged yet." : parts.appLog),
            section("iOS's errors about the app, since it opened", parts.systemLog.isEmpty ? "None." : parts.systemLog.joined(separator: "\n")),
            section("Crashes and hangs iOS reported", parts.crashes.isEmpty ? "None." : parts.crashes.joined(separator: "\n\n")),
            homeText(parts.home),
        ].joined(separator: "\n\n") + "\n"
    }

    static func homeText(_ part: HomePart) -> String {
        switch part {
        case .notPaired:
            return section("Quai Home", "This iPhone isn't paired.")
        case let .failed(message):
            return section("Quai Home", "Its logs couldn't be read: \(message)")
        case let .read(report):
            let logs = report.logs.map { "\(time($0.at)) [\($0.level)] \($0.text)" }
            let journal = report.journal.map(journalLine)
            return [
                section("Quai Home", "Quai Home \(report.version), up for \(Int(report.uptimeSeconds)) s"),
                section("Quai Home's log", logs.isEmpty ? "Nothing logged since it started." : logs.joined(separator: "\n")),
                section("Quai Home's journal, newest first", journal.isEmpty ? "Empty." : journal.joined(separator: "\n")),
            ].joined(separator: "\n\n")
        }
    }

    /// "2026-12-03T18:00:00.000Z [warn] radarr media.grabbed: Radarr grabbed Dune · Indexer: C411".
    static func journalLine(_ entry: Components.Schemas.JournalEntry) -> String {
        let metadata = (entry.metadata ?? []).map { " · \($0.label): \($0.value)" }.joined()
        return "\(time(entry.at)) [\(entry.level.rawValue)] \(entry.source.rawValue) \(entry.kind): \(entry.text)\(metadata)"
    }

    /// The text with each of `secrets` taken out: the device token, should anything have caught it.
    static func redacted(_ text: String, secrets: [String]) -> String {
        secrets.filter { $0.count >= 4 }.reduce(text) { $0.replacingOccurrences(of: $1, with: "<redacted>") }
    }

    /// "Quai report 2026-12-03 18.00.txt", in the iPhone's time zone.
    static func fileName(at date: Date, in zone: TimeZone = .current) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd HH.mm"
        return "Quai report \(formatter.string(from: date)).txt"
    }

    private static func section(_ title: String, _ body: String) -> String {
        "## \(title)\n\(body)"
    }

    private static func time(_ epochMilliseconds: Double) -> String {
        LogFile.timestamp(Date(timeIntervalSince1970: epochMilliseconds / 1000))
    }

    /// iOS's own lines about this launch of the app at error level or above, from frameworks rather
    /// than Quai (whose lines the app's log has): the network, Live Activities, SwiftUI. The last `limit`.
    static func systemLog(limit: Int = 300) -> [String] {
        guard let store = try? OSLogStore(scope: .currentProcessIdentifier),
              let entries = try? store.getEntries()
        else { return [] }
        let lines = entries.lazy
            .compactMap { $0 as? OSLogEntryLog }
            .filter { $0.subsystem != AppLog.subsystem && $0.level.rawValue >= OSLogEntryLog.Level.error.rawValue }
            .map { "\(LogFile.timestamp($0.date)) [\($0.level == .fault ? "fault" : "error")] \($0.subsystem) \($0.category): \($0.composedMessage)" }
        return Array(Array(lines).suffix(limit))
    }

    /// Writes the report for this iPhone in a temporary file, to share: Quai Home's part read now.
    @MainActor static func write(for connection: Connection, at date: Date = .now) async -> URL? {
        AppLog.info("Making a report")
        let home: HomePart
        if connection.isPaired {
            do {
                home = try await .read(connection.homeReport())
            } catch {
                home = .failed(error.quaiMessage)
            }
        } else {
            home = .notPaired
        }
        let diagnostics = connection.diagnostics(at: date)
        let secrets = connection.reportSecrets
        let url = FileManager.default.temporaryDirectory.appending(path: fileName(at: date))
        // Reading the logs and iOS's takes a moment: off the main thread.
        let written = await Task.detached {
            let parts = Parts(
                diagnostics: diagnostics,
                appLog: AppLog.kept(),
                systemLog: ReportFile.systemLog(),
                crashes: CrashReports.all(),
                home: home
            )
            let report = ReportFile.redacted(ReportFile.text(parts), secrets: secrets)
            return (try? Data(report.utf8).write(to: url, options: .atomic)) != nil
        }.value
        return written ? url : nil
    }
}

/// A report written, to share: `sheet(item:)` shows it.
struct SharedReport: Identifiable {
    let url: URL
    var id: URL { url }
}
