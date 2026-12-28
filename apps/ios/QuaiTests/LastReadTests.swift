import Foundation
import Testing
@testable import Quai

/// What the iPhone last read of its home stays on it across launches, per pairing.
struct LastReadTests {
    private struct Titles: Codable, Equatable {
        var items: [String]
    }

    private let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)

    @Test func whatWasNeverKeptIsNotThere() {
        #expect(LastRead.of(token: "julie", in: root).read(Titles.self, named: "library") == nil)
    }

    @Test func whatWasKeptIsThereAtTheNextLaunch() {
        LastRead.of(token: "julie", in: root).write(Titles(items: ["Dune"]), named: "library")
        // Another launch: a new value for the same pairing.
        #expect(LastRead.of(token: "julie", in: root).read(Titles.self, named: "library") == Titles(items: ["Dune"]))
    }

    @Test func theLastValueKeptIsTheOneRead() {
        let lastRead = LastRead.of(token: "julie", in: root)
        lastRead.keep(Titles(items: ["Dune"]), named: "library")
        lastRead.keep(Titles(items: ["Dune", "Severance"]), named: "library")
        LastRead.writes.sync {}
        #expect(lastRead.read(Titles.self, named: "library") == Titles(items: ["Dune", "Severance"]))
    }

    @Test func eachListHasItsOwnFile() {
        let lastRead = LastRead.of(token: "julie", in: root)
        lastRead.write(Titles(items: ["Dune"]), named: "library")
        #expect(lastRead.read(Titles.self, named: "fixes") == nil)
    }

    @Test func anotherPairingStartsWithNothing() {
        LastRead.of(token: "julie", in: root).write(Titles(items: ["Dune"]), named: "library")
        #expect(LastRead.of(token: "mathieu", in: root).read(Titles.self, named: "library") == nil)
    }

    @Test func itsFolderNeverNamesTheToken() {
        #expect(!LastRead.of(token: "julie", in: root).directory.path.contains("julie"))
    }

    /// A file an app from before wrote, in a shape this one doesn't know.
    @Test func aFileItCantReadIsNotRead() {
        let lastRead = LastRead.of(token: "julie", in: root)
        lastRead.write(["items": 3], named: "library")
        #expect(lastRead.read(Titles.self, named: "library") == nil)
    }

    @Test func leavingTheHomeKeepsNothingOfIt() {
        let lastRead = LastRead.of(token: "julie", in: root)
        lastRead.keep(Titles(items: ["Dune"]), named: "library")
        LastRead.clear(root)
        LastRead.writes.sync {}
        #expect(lastRead.read(Titles.self, named: "library") == nil)
    }
}
