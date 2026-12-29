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

    private func hours(_ moved: [(Double, Double)]) -> [Components.Schemas.TransferHour] {
        moved.enumerated().map { .init(at: Double($0.offset) * 3_600_000, uploadedBytes: $0.element.0, downloadedBytes: $0.element.1) }
    }

    @Test func theDayAddsItsHoursUpAndScalesEachBarToTheBusiestHour() throws {
        let day = try #require(TransfersDay(hours([(100, 0), (400, 2000), (200, 1000)])))
        #expect(day.uploaded == 700)
        #expect(day.downloaded == 3000)
        // What is sent and what is taken each have their own scale.
        #expect(day.sent == [0.25, 1, 0.5])
        #expect(day.taken == [0, 1, 0.5])
        #expect(day.sentLine == "↑ \(Format.bytes(700))")
        #expect(day.takenLine == "↓ \(Format.bytes(3000))")
        #expect(day.sends)
        #expect(day.takes)
    }

    @Test func aDayWhereNothingMovedIsFlatAndAtZero() throws {
        let day = try #require(TransfersDay(hours([(0, 0), (0, 0)])))
        #expect(day.sent == [0, 0])
        #expect(day.taken == [0, 0])
        #expect(!day.sends)
        #expect(!day.takes)
        #expect(day.takenLine == "↓ \(Format.bytes(0))")
    }

    @Test func aHomeOnlySeedingHasNothingTaken() throws {
        let day = try #require(TransfersDay(hours([(228, 0), (456, 0)])))
        #expect(day.sent == [0.5, 1])
        #expect(day.taken == [0, 0])
        #expect(day.sends)
        #expect(!day.takes)
    }

    @Test func noDayFromAQuaiHomeThatKeepsNoHours() {
        #expect(TransfersDay(nil) == nil)
        #expect(TransfersDay([]) == nil)
    }

    @Test func theDayIsDrawnAndSpokenUnlessTheSmallTileSaysAClientIsDown() throws {
        let seeds = try #require(TransfersReading(transfers(down: 0, up: 228)))
        let down = try #require(TransfersReading(transfers(notAnswering: [.qbittorrent])))
        #expect(TransfersTile.drawsDay(small: false, reading: seeds))
        #expect(TransfersTile.drawsDay(small: false, reading: down))
        #expect(TransfersTile.drawsDay(small: true, reading: seeds))
        // Small, a client down is all it says.
        #expect(!TransfersTile.drawsDay(small: true, reading: down))
    }

    @Test func aBarShowsOnceAnythingMovedHoweverLittle() {
        #expect(TransfersBars.height(0, in: 30) == 0)
        #expect(TransfersBars.height(0.001, in: 30) == 2)
        #expect(TransfersBars.height(0.5, in: 30) == 15)
        #expect(TransfersBars.height(1, in: 30) == 30)
    }

    @Test func itNamesTheHomesOnlyDownloadClientAndCountsSeveral() {
        func clients(_ services: [Components.Schemas.Service]) -> String? {
            Components.Schemas.ServicesOverview(items: services.map { .init(service: $0, answers: true) }).downloadClients
        }
        #expect(clients([.radarr, .qbittorrent, .jellyfin]) == "qBittorrent")
        // One that doesn't answer is still the home's, and Usenet's count too.
        #expect(clients([.qbittorrent, .sabnzbd]) == "2 clients")
        #expect(clients([.radarr, .jellyfin]) == nil)
        #expect(clients([]) == nil)
    }

    @Test func theHeaderSaysWhoseSpeedsTheseAreAndOverHowLong() throws {
        let day = try #require(TransfersDay(hours([(100, 0)])))
        #expect(TransfersTile.detail(whose: "qBittorrent", day: day) == "qBittorrent · 24 h")
        #expect(TransfersTile.detail(whose: "2 clients", day: day) == "2 clients · 24 h")
        // The speeds alone draw no day; the services not read yet name no client.
        #expect(TransfersTile.detail(whose: "qBittorrent", day: nil) == "qBittorrent")
        #expect(TransfersTile.detail(whose: nil, day: day) == "24 h")
        #expect(TransfersTile.detail(whose: nil, day: nil) == nil)
    }

    @Test func theHeaderNamesNoClientWhileNoneAnswers() throws {
        let seeds = try #require(TransfersReading(transfers(down: 0, up: 228)))
        let idle = try #require(TransfersReading(transfers(down: 0)))
        let down = try #require(TransfersReading(transfers(notAnswering: [.qbittorrent])))
        #expect(TransfersTile.whose("qBittorrent", reading: seeds) == "qBittorrent")
        #expect(TransfersTile.whose("qBittorrent", reading: idle) == "qBittorrent")
        #expect(TransfersTile.whose("qBittorrent", reading: down) == nil)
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

    @Test func nothingIsReadOnceNeitherTileIsFollowed() {
        #expect(FollowedTiles(transfers: false, machine: false).isEmpty)
        #expect(!FollowedTiles(transfers: true, machine: false).isEmpty)
        #expect(!FollowedTiles(transfers: false, machine: true).isEmpty)
    }

    @Test @MainActor func aReadThatHangsHoldsNoOtherAndIsntAskedAgain() async throws {
        let asked = Asked()
        let following = Task {
            await HomeFollow.each([
                { asked.quick += 1 },
                {
                    asked.hanging += 1
                    try? await Task.sleep(for: .seconds(600))
                },
            ], every: .milliseconds(5), patience: .milliseconds(5))
        }
        for _ in 0..<200 where asked.quick < 3 { try await Task.sleep(for: .milliseconds(50)) }
        #expect(asked.quick >= 3)
        #expect(asked.hanging == 1)
        // Left, it ends at once, the one that hangs with it.
        following.cancel()
        await following.value
    }

    @Test func theDotBeatsWhileTheReadsAnswerAndIsStillWithReduceMotion() {
        #expect(FollowDot.beats(follows: true, reduceMotion: false))
        #expect(!FollowDot.beats(follows: false, reduceMotion: false))
        #expect(!FollowDot.beats(follows: true, reduceMotion: true))
    }
}

/// How many times each read was asked.
@MainActor private final class Asked {
    var quick = 0
    var hanging = 0
}
