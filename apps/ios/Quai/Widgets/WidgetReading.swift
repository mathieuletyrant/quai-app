import CryptoKit
import Foundation

/// What a Widget has to show.
enum WidgetContent<Answer> {
    /// No home to ask: the Widget offers to pair.
    case notPaired
    /// The home doesn't answer, and never did for this Widget.
    case silent
    /// What the home answered; `offlineSince`, when that was, once it no longer answers.
    case read(Answer, offlineSince: Date?)
}

extension WidgetContent {
    /// What the home answered, now or before it went silent.
    var answer: Answer? {
        guard case let .read(answer, _) = self else { return nil }
        return answer
    }
}

extension WidgetContent: Equatable where Answer: Equatable {}
extension WidgetContent: Sendable where Answer: Sendable {}

/// The last answer a Widget read, kept for when the home doesn't answer.
struct KeptAnswer<Answer: Codable>: Codable {
    let answer: Answer
    let readAt: Date
    /// The pairing it was read with: an iPhone paired to another home never shows this one's.
    let pairing: String
}

/// Where the Widgets keep their last answers: a file each, in the extension's own container.
struct KeptAnswers {
    let directory: URL

    static let shared = KeptAnswers(directory: .applicationSupportDirectory.appending(path: "Widgets", directoryHint: .isDirectory))

    /// Nil when nothing was kept under this pairing, or an older app kept it in another shape.
    func answer<Answer: Codable>(_ name: String, for session: ServerSession) -> KeptAnswer<Answer>? {
        guard let data = try? Data(contentsOf: file(name)),
              let kept = try? JSONDecoder().decode(KeptAnswer<Answer>.self, from: data),
              kept.pairing == Self.pairing(session) else { return nil }
        return kept
    }

    func keep(_ answer: some Codable, as name: String, for session: ServerSession, at date: Date) {
        let kept = KeptAnswer(answer: answer, readAt: date, pairing: Self.pairing(session))
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        // Titles and who asked for them, read again from the home anyway: not in a backup.
        var excluded = directory, values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? excluded.setResourceValues(values)
        try? JSONEncoder().encode(kept).write(to: file(name), options: .atomic)
    }

    func clear() { try? FileManager.default.removeItem(at: directory) }

    private func file(_ name: String) -> URL { directory.appending(path: "\(name).json") }

    /// Tells one pairing from another, without its token on the disk.
    private static func pairing(_ session: ServerSession) -> String {
        SHA256.hash(data: Data(session.token.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// How a Widget reads its home: once, then what it kept if the home doesn't answer.
enum WidgetReader {
    /// iOS gives a Widget about 30 seconds to be ready: past this, the home doesn't answer.
    static let timeout: Duration = .seconds(20)

    static func read<Answer: Codable & Sendable>(
        _ name: String,
        session: ServerSession?,
        kept: KeptAnswers = .shared,
        now: Date = .now,
        timeout: Duration = timeout,
        ask: @escaping @Sendable (ServerSession) async throws -> Answer
    ) async -> WidgetContent<Answer> {
        guard let session else {
            kept.clear()
            return .notPaired
        }
        do {
            let answer = try await answer(within: timeout) { try await ask(session) }
            kept.keep(answer, as: name, for: session, at: now)
            return .read(answer, offlineSince: nil)
        } catch {
            AppLog.error("Widget \(name) not read: \(error.quaiMessage)", .connection)
            // Removed in the console: what was read is no longer this iPhone's to show.
            if error.quaiError as? ConnectionError == .removed {
                kept.clear()
                return .notPaired
            }
            guard let last: KeptAnswer<Answer> = kept.answer(name, for: session) else { return .silent }
            return .read(last.answer, offlineSince: last.readAt)
        }
    }

    /// What `work` answers, or `unreachable` past `timeout`.
    static func answer<Answer: Sendable>(
        within timeout: Duration = timeout,
        _ work: @escaping @Sendable () async throws -> Answer
    ) async throws -> Answer {
        try await withThrowingTaskGroup(of: Answer.self) { group in
            group.addTask { try await work() }
            group.addTask {
                try await Task.sleep(for: timeout)
                throw ConnectionError.unreachable
            }
            defer { group.cancelAll() }
            guard let first = try await group.next() else { throw ConnectionError.unreachable }
            return first
        }
    }
}
