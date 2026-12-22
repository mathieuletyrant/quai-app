import SwiftUI

/// What a screen asks of Quai Home (a button's work, a setting to save): what waits for its answer, and why the
/// last one couldn't be done. One rule for every button: it waits, its end is felt, a refusal is said, and work
/// given up (its screen closed) says nothing.
@MainActor @Observable
final class Asking {
    /// What couldn't be done: "Couldn't approve it".
    private(set) var title = ""
    /// Why. A new ask forgets the last one's.
    var failure: String?
    private var waiting: [AnyHashable] = []

    var isWaiting: Bool { !waiting.isEmpty }

    /// Whether the ask about this one (a request's id, a torrent's) waits.
    func isWaiting(for subject: AnyHashable) -> Bool { waiting.contains(subject) }

    /// Asks from a button. `subject` is what it is about, where a screen has several; `felt` is false for a setting,
    /// saved as it is changed. `then` runs once it is done, still waiting; `ended` last, done or not.
    func run<Value>(
        _ subject: AnyHashable = "",
        failing title: String = "",
        felt: Bool = true,
        _ work: @escaping @MainActor () async throws -> Value,
        then: @escaping @MainActor (Value) async -> Void = { _ in },
        ended: @escaping @MainActor () -> Void = {}
    ) {
        Task {
            await ask(subject, failing: title, felt: felt, work, then: then)
            ended()
        }
    }

    /// The same, waited for.
    func ask<Value>(
        _ subject: AnyHashable = "",
        failing title: String = "",
        felt: Bool = true,
        _ work: @escaping @MainActor () async throws -> Value,
        then: @escaping @MainActor (Value) async -> Void = { _ in }
    ) async {
        failure = nil
        waiting.append(subject)
        // One of them: the same setting saved twice waits until both are answered.
        defer { if let place = waiting.firstIndex(of: subject) { waiting.remove(at: place) } }
        do {
            let value = if felt { try await Felt.result(await work()) } else { try await work() }
            await then(value)
        } catch {
            guard let message = error.message(replacing: nil) else { return }
            self.title = title
            failure = message
        }
    }
}

extension View {
    /// What couldn't be done, and why, in an alert.
    func failureAlert(_ asking: Asking) -> some View {
        failureAlert(asking.title, failure: Binding(get: { asking.failure }, set: { asking.failure = $0 }))
    }
}
