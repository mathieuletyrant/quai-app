import Foundation
import os

/// What the app does, for a report: each line goes to iOS's log (Console, a sysdiagnose) and to a
/// file of the app's own, kept across launches, which iOS's log isn't for the app to read back.
/// Never a token, a key or a pairing code.
enum AppLog {
    static let subsystem = "com.mathieuletyrant.quai"

    /// What a line is about.
    enum Category: String, Sendable {
        case app, connection, pairing, push
    }

    enum Level: String, Sendable {
        case info, error
    }

    /// Lines are written in order, off the main thread.
    private static let queue = DispatchQueue(label: "com.mathieuletyrant.quai.log")
    private static let file = LogFile(directory: .applicationSupportDirectory.appending(path: "Logs"))

    static func info(_ message: String, _ category: Category = .app) {
        write(.info, message, category)
    }

    static func error(_ message: String, _ category: Category = .app) {
        write(.error, message, category)
    }

    /// Everything the file keeps, oldest first, once the lines logged so far are written.
    static func kept() -> String {
        queue.sync { file.text() }
    }

    private static func write(_ level: Level, _ message: String, _ category: Category) {
        let logger = Logger(subsystem: subsystem, category: category.rawValue)
        switch level {
        case .info: logger.info("\(message, privacy: .public)")
        case .error: logger.error("\(message, privacy: .public)")
        }
        let line = LogFile.line(level, category, message, at: .now)
        queue.async { file.append(line) }
    }
}

/// The app's log on its disk: one line per thing, in two files of `limit` bytes at most, the older
/// dropped when the newer is full, so a report holds the last hours, past launches and crashes included.
struct LogFile: Sendable {
    let directory: URL
    var limit = 512 * 1024

    private var current: URL { directory.appending(path: "app.log") }
    private var previous: URL { directory.appending(path: "app.1.log") }

    /// "2026-12-03T18:00:00.000Z [error] connection: GET /api/library failed: …".
    static func line(_ level: AppLog.Level, _ category: AppLog.Category, _ message: String, at date: Date) -> String {
        "\(timestamp(date)) [\(level.rawValue)] \(category.rawValue): \(message)"
    }

    static func timestamp(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    func append(_ line: String) {
        let data = Data((line + "\n").utf8)
        let manager = FileManager.default
        try? manager.createDirectory(at: directory, withIntermediateDirectories: true)
        let size = (try? manager.attributesOfItem(atPath: current.path(percentEncoded: false)))?[.size] as? Int ?? 0
        if size > 0, size + data.count > limit {
            try? manager.removeItem(at: previous)
            try? manager.moveItem(at: current, to: previous)
        }
        guard let handle = try? FileHandle(forWritingTo: current) else {
            try? data.write(to: current)
            return
        }
        defer { try? handle.close() }
        _ = try? handle.seekToEnd()
        try? handle.write(contentsOf: data)
    }

    /// Both files, oldest line first.
    func text() -> String {
        [previous, current].compactMap { try? String(contentsOf: $0, encoding: .utf8) }.joined()
    }
}
