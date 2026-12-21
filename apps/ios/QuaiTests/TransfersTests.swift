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
        #expect(both.up == "↑ \(Format.speed(1_100_000))")
        #expect(both.downloads && both.uploads)
        let seeds = try #require(TransfersReading(transfers(down: 0, up: 31_000)))
        #expect(!seeds.downloads && seeds.uploads)
        let takes = try #require(TransfersReading(transfers(down: 5000, up: 0)))
        #expect(takes.downloads && !takes.uploads)
    }

    @Test func theLargeTileHasItsTwoSpeedsOnlyWhileSomethingMoves() throws {
        let both = try #require(TransfersReading(transfers(down: 12_400_000, up: 1_100_000)))
        #expect(both.speeds?.down == Format.speed(12_400_000))
        #expect(both.speeds?.up == Format.speed(1_100_000))
        let seeds = try #require(TransfersReading(transfers(down: 0, up: 31_000)))
        #expect(seeds.speeds?.down == Format.speed(0))
        // Idle or no client answering: one word in their place.
        #expect(try #require(TransfersReading(transfers(down: 0))).speeds == nil)
        #expect(try #require(TransfersReading(transfers(notAnswering: [.qbittorrent]))).speeds == nil)
    }

    @Test func aSpeedIsCutIntoItsNumberAndItsUnit() {
        #expect(TileSpeed.parts(of: "12.4 MB/s") == ("12.4", "MB/s"))
        #expect(TileSpeed.parts(of: "0 bytes/s") == ("0", "bytes/s"))
        // French groups thousands with a space: the number keeps it.
        #expect(TileSpeed.parts(of: "1 024 kB/s") == ("1 024", "kB/s"))
        #expect(TileSpeed.parts(of: "fast") == ("fast", ""))
        #expect(TileSpeed.parts(of: "") == ("", ""))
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
