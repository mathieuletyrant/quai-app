import Foundation
import Testing
@testable import Quai

/// Saves made in a row are written once, the last one, and none overwrites a newer one.
@MainActor
struct SettledSaveTests {
    @MainActor
    private final class Written {
        var values: [Int] = []
    }

    @Test func savesInARowWriteTheLastOneOnly() async throws {
        let written = Written()
        let save = SettledSave(pause: .milliseconds(50))
        var saves: [Task<Void, any Error>] = []
        for value in 1...5 {
            let made = Task { try await save.save { written.values.append(value) } }
            saves.append(made)
        }
        for made in saves {
            try await made.value
        }
        #expect(written.values.count == 1)
        // One made later is its own.
        try await save.save { written.values.append(6) }
        #expect(written.values.last == 6)
    }

    @Test func aSaveWaitsForTheOneBeingWritten() async throws {
        let written = Written()
        let save = SettledSave(pause: .milliseconds(10))
        let slow = Task {
            try await save.save {
                try await Task.sleep(for: .milliseconds(200))
                written.values.append(1)
            }
        }
        try await Task.sleep(for: .milliseconds(80))
        try await save.save { written.values.append(2) }
        try await slow.value
        #expect(written.values == [1, 2])
    }

    @Test func aReadMadeAroundASaveIsNotShown() async throws {
        let save = SettledSave(pause: .milliseconds(50))
        #expect(try await save.read { 1 } == 1)
        let saving = Task { try await save.save {} }
        try await Task.sleep(for: .milliseconds(10))
        #expect(try await save.read { 2 } == nil)
        try await saving.value
        #expect(try await save.read { 3 } == 3)
    }

    @Test func aFailedSaveSaysSoAndTheNextOneIsWritten() async throws {
        let written = Written()
        let save = SettledSave(pause: .milliseconds(10))
        await #expect(throws: ConnectionError.unreachable) {
            try await save.save { throw ConnectionError.unreachable }
        }
        try await save.save { written.values.append(1) }
        #expect(written.values == [1])
    }
}
