import Foundation

/// The saves of one setting: those made in a row (a Stepper held down) are written once, the last one, when
/// nothing changed for a moment; and one write at a time, so an older value never lands last.
@MainActor
final class SettledSave {
    private let pause: Duration
    /// How many saves were made, or were done: a read that saw another number may be older than what is shown.
    private var changes = 0
    private var newest = 0
    private var waiting = 0
    private var writing: Task<Void, any Error>?

    init(pause: Duration = .milliseconds(400)) {
        self.pause = pause
    }

    /// Writes once nothing newer is saved; a save another one replaced returns with nothing written.
    func save(_ write: @escaping @MainActor () async throws -> Void) async throws {
        changes += 1
        newest += 1
        waiting += 1
        defer {
            waiting -= 1
            changes += 1
        }
        let mine = newest
        try await Task.sleep(for: pause)
        guard mine == newest else { return }
        let previous = writing
        let current = Task {
            _ = await previous?.result
            try await write()
        }
        writing = current
        try await current.value
    }

    /// What was read, unless a save was made meanwhile or isn't written yet: what is shown is newer then.
    func read<Value>(_ read: () async throws -> Value) async throws -> Value? {
        let before = changes
        let value = try await read()
        return before == changes && waiting == 0 ? value : nil
    }
}
