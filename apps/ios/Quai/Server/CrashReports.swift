import Foundation
import MetricKit

/// The crashes, hangs and terminations iOS tells the app about (MetricKit), kept for a report. iOS
/// hands each one at a later launch, with its call stack (addresses, symbolicated with the build's
/// dSYM). They stay on the iPhone: they leave it only in a report the user shares.
final class CrashReports: NSObject, MXMetricManagerSubscriber, Sendable {
    static let shared = CrashReports()
    private static let kept = CrashFiles()

    /// Asks iOS for them from now on, and keeps those it already has.
    static func start() {
        MXMetricManager.shared.add(shared)
        save(MXMetricManager.shared.pastDiagnosticPayloads)
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        Self.save(payloads)
    }

    private static func save(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            kept.save(payload.jsonRepresentation(), endedAt: payload.timeStampEnd)
            AppLog.error("iOS reported \(summary(payload)) up to \(LogFile.timestamp(payload.timeStampEnd))")
        }
    }

    /// "1 crash, 2 hangs".
    private static func summary(_ payload: MXDiagnosticPayload) -> String {
        let counts = [
            ("crash", payload.crashDiagnostics?.count ?? 0),
            ("hang", payload.hangDiagnostics?.count ?? 0),
            ("CPU exception", payload.cpuExceptionDiagnostics?.count ?? 0),
            ("disk write exception", payload.diskWriteExceptionDiagnostics?.count ?? 0),
            ("app launch diagnostic", payload.appLaunchDiagnostics?.count ?? 0),
        ]
        let said = counts.filter { $0.1 > 0 }.map { "\($0.1) \($0.0)\($0.1 > 1 ? "s" : "")" }
        return said.isEmpty ? "a diagnostic" : said.joined(separator: ", ")
    }

    /// Each one kept, oldest first, as pretty JSON.
    static func all() -> [String] {
        kept.all()
    }

    /// The JSON indented, its keys sorted; as it is when it isn't JSON.
    static func pretty(_ data: Data) -> String {
        guard let object = try? JSONSerialization.jsonObject(with: data),
              let indented = try? JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys])
        else { return String(decoding: data, as: UTF8.self) }
        return String(decoding: indented, as: UTF8.self)
    }
}

/// The diagnostics kept on the iPhone: one JSON file each in `directory`, the newest `limit`.
struct CrashFiles: Sendable {
    var directory = URL.applicationSupportDirectory.appending(path: "Diagnostics")
    /// The last ones, enough to see a crash that comes back.
    var limit = 10

    /// Keeps one that ended at `date`, and removes the oldest past `limit`.
    func save(_ json: Data, endedAt date: Date) {
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        // Named for when it ended, so the names sort oldest first.
        let name = "\(Int(date.timeIntervalSince1970))-\(UUID().uuidString.prefix(8)).json"
        try? json.write(to: directory.appending(path: name))
        for old in names().dropLast(limit) {
            try? FileManager.default.removeItem(at: directory.appending(path: old))
        }
    }

    /// Each one, oldest first, as pretty JSON.
    func all() -> [String] {
        names().compactMap { name in
            guard let data = try? Data(contentsOf: directory.appending(path: name)) else { return nil }
            return CrashReports.pretty(data)
        }
    }

    private func names() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: directory.path(percentEncoded: false))) ?? [])
            .filter { $0.hasSuffix(".json") }
            .sorted()
    }
}
