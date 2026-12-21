import Foundation
import Testing
@testable import Quai

struct TransfersTests {
    private func transfers(down: Double? = nil, up: Double = 0, notAnswering: Components.Schemas.Transfers.NotAnsweringPayload = []) -> Components.Schemas.Transfers {
        .init(speeds: down.map { .init(down: $0, up: up) }, notAnswering: notAnswering)
    }

    @Test func downloadingTheDownloadSpeedIsTheReadingAndTheUploadUnderIt() throws {
        let reading = try #require(TransfersReading(transfers(down: 12_400_000, up: 1_100_000)))
        #expect(reading == .moving(down: 12_400_000, up: 1_100_000))
        #expect(reading.down == "↓ \(Format.speed(12_400_000))")
        #expect(reading.under == "↑ \(Format.speed(1_100_000))")
        #expect(reading.downloads)
        #expect(!reading.onlySeeds)
    }

    @Test func theLargeTileReadsBothSpeedsWholeEachGreyAtZero() throws {
        let both = try #require(TransfersReading(transfers(down: 12_400_000, up: 1_100_000)))
        #expect(both.isMoving)
        #expect(both.up == "↑ \(Format.speed(1_100_000))")
        #expect(both.downloads && both.uploads)
        let seeds = try #require(TransfersReading(transfers(down: 0, up: 31_000)))
        #expect(seeds.isMoving)
        #expect(!seeds.downloads && seeds.uploads)
        let takes = try #require(TransfersReading(transfers(down: 5000, up: 0)))
        #expect(takes.downloads && !takes.uploads)
        // Idle or no client answering: one word in their place.
        #expect(try !#require(TransfersReading(transfers(down: 0))).isMoving)
        #expect(try !#require(TransfersReading(transfers(notAnswering: [.qbittorrent]))).isMoving)
    }

    @Test func theCountsSayHowManyTorrentsDownloadSeedOrAreStopped() {
        let english = Locale(identifier: "en_US")
        typealias Counts = Components.Schemas.TorrentCounts
        #expect(Counts(downloading: 2, seeding: 8, stopped: 1).line(locale: english) == "2 downloading · 8 seeding · 1 stopped")
        // A state none is in stays, at zero: the line never changes shape.
        #expect(Counts(downloading: 0, seeding: 1214, stopped: 0).line(locale: english) == "0 downloading · 1,214 seeding · 0 stopped")
        #expect(Counts(downloading: 0, seeding: 0, stopped: 0).line(locale: english) == "0 downloading · 0 seeding · 0 stopped")
    }

    @Test func aQuaiHomeThatDoesntCountTheTorrentsLeavesThemOut() {
        #expect(transfers(down: 12_400_000).counts == nil)
    }

    @Test func aHomeJustPairedOwesItsHealthSoItsTileOpensWithoutARelaunch() {
        // No version read yet: the tile doesn't open, and the next refresh reads it.
        #expect(!WhatsNew.home(nil, has: WhatsNew.torrentsHome))
        #expect(Connection.healthIsOwed(isPaired: true, version: nil))
        // Read, it isn't asked again; not paired, there is no home to ask.
        #expect(!Connection.healthIsOwed(isPaired: true, version: "1.0.0"))
        #expect(!Connection.healthIsOwed(isPaired: false, version: nil))
    }

    @Test func seedingOnlyTheUploadIsWhatIsRead() throws {
        let reading = try #require(TransfersReading(transfers(down: 0, up: 2_300_000)))
        #expect(!reading.downloads)
        #expect(reading.onlySeeds)
        #expect(reading.down == "↓ \(Format.speed(0))")
    }

    @Test func nothingMovingIsIdle() throws {
        let reading = try #require(TransfersReading(transfers(down: 0)))
        #expect(reading == .idle)
        #expect(reading.under == "Idle")
        #expect(!reading.downloads)
        #expect(!reading.onlySeeds)
        #expect(reading.spoken == "Transfers, idle")
    }

    @Test func noClientAnsweringSaysTheFirstByName() throws {
        let reading = try #require(TransfersReading(transfers(notAnswering: [.qbittorrent, .deluge])))
        #expect(reading == .notAnswering("qBittorrent"))
        #expect(reading.down == "—")
        #expect(reading.under == "qBittorrent down")
        #expect(reading.isNotAnswering)
    }

    @Test func oneOfTwoNotAnsweringTheOthersSpeedsStay() throws {
        let reading = try #require(TransfersReading(transfers(down: 1_000_000, notAnswering: [.deluge])))
        #expect(reading == .moving(down: 1_000_000, up: 0))
    }

    @Test func aHomeWithoutADownloadClientHasNoTile() {
        #expect(TransfersReading(transfers()) == nil)
    }

    @Test func aSpeedOfZeroIsANumberNotAWord() {
        #expect(Format.speed(0).hasPrefix("0"))
    }

    @Test func theHomeFollowsOnlyWhileTheTileCanBeSeen() {
        #expect(HomeFollow(tab: .home, active: true, shown: true, hidden: false).follows)
        // Another tab, the app behind, a screen over the Home, the tile hidden: nothing is read.
        #expect(!HomeFollow(tab: .library, active: true, shown: true, hidden: false).follows)
        #expect(!HomeFollow(tab: .home, active: false, shown: true, hidden: false).follows)
        #expect(!HomeFollow(tab: .home, active: true, shown: false, hidden: false).follows)
        #expect(!HomeFollow(tab: .home, active: true, shown: true, hidden: true).follows)
    }

    @Test func theDotBeatsWhileTheReadsAnswerAndIsStillWithReduceMotion() {
        #expect(FollowDot.beats(follows: true, reduceMotion: false))
        #expect(!FollowDot.beats(follows: false, reduceMotion: false))
        #expect(!FollowDot.beats(follows: true, reduceMotion: true))
    }
}
