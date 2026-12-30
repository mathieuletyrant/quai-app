import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// Free up space's rows: where a title's torrents seed, and what the sheet says when a service is missing.
struct FreeUpSpaceTests {
    private let english = Locale(identifier: "en_US")

    private func list(_ json: String) throws -> Components.Schemas.SeedingOnly {
        try JSONDecoder().decode(Components.Schemas.SeedingOnly.self, from: Data(json.utf8))
    }

    @Test func aTitleSaysHowManyTorrentsHoldItWhereEachSeedsAndWhyWhenNotSimplyGone() throws {
        let seeding = try list(#"""
        {"items":[
          {"id":"a","title":"About Time (2013)","sizeBytes":5249489599,"why":"notInLibrary","torrents":[
            {"hash":"b","name":"About.Time","ratio":0.531,"tracker":"tracker.c411.org"},
            {"hash":"a","name":"About.Time","ratio":0}
          ]},
          {"id":"c","title":"Andor · Season 1","sizeBytes":21200000000,"why":"unlinked","torrents":[
            {"hash":"c","name":"Andor","ratio":1.65,"tracker":"theoldschool.cc"},
            {"hash":"d","name":"Andor","ratio":0.2,"tracker":"theoldschool.cc"}
          ]},
          {"id":"e","title":"Runner (2026)","sizeBytes":1,"why":"noFile","torrents":[{"hash":"e","name":"Runner","ratio":2}]}
        ],"sizeBytes":26449489600,"unavailable":[]}
        """#)
        #expect(seeding.items[0].detail() == "2 torrents")
        #expect(seeding.items[0].torrents.map { $0.detail(locale: english) } == ["ratio 0.53 · tracker.c411.org", "ratio 0.00"])
        #expect(seeding.items[1].detail() == "2 torrents · Cleanuparr found it unlinked")
        // One torrent alike: where it seeds unfolds.
        #expect(seeding.items[2].detail() == "1 torrent · in the library without a file")
        #expect(seeding.items[2].torrents.map { $0.detail(locale: english) } == ["ratio 2.00"])
        #expect(seeding.note == nil)
    }

    @Test func aLargeStorageTileCarriesTheLineWhileAnythingOnlySeeds() throws {
        let seeding = try list(#"""
        {"items":[{"id":"a","title":"Up (2009)","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"a","name":"Up","ratio":1}]}],
         "sizeBytes":1,"unavailable":[]}
        """#)
        let nothing = try list(#"{"items":[],"sizeBytes":0,"unavailable":[]}"#)
        #expect(FreeUpSpaceLine.list(seeding, small: false) == seeding)
        // No room on a small tile; nothing to say while nothing only seeds, or before the list is read.
        #expect(FreeUpSpaceLine.list(seeding, small: true) == nil)
        #expect(FreeUpSpaceLine.list(nothing, small: false) == nil)
        #expect(FreeUpSpaceLine.list(nil, small: false) == nil)
    }

    @Test func aTitleShowsItsShortestSeedTimeAndEachTorrentItsOwn() throws {
        let seeding = try list(#"""
        {"items":[
          {"id":"a","title":"About Time (2013)","sizeBytes":1,"why":"notInLibrary","torrents":[
            {"hash":"a","name":"About.Time","ratio":2.1,"tracker":"c411.org","seedingSeconds":18144000},
            {"hash":"b","name":"About Time.mkv","ratio":0.04,"tracker":"lantern.example","seedingSeconds":259200}
          ]},
          {"id":"c","title":"Up (2009)","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"c","name":"Up","ratio":1}]}
        ],"sizeBytes":2,"unavailable":[]}
        """#)
        // The cross-seed added 3 days ago, not the original's 7 months: the one a tracker may still count on.
        #expect(seeding.items[0].seedTime == 259_200)
        #expect(seeding.items[0].torrents.map { $0.detail(locale: english) } == [
            "ratio 2.10 · seeded 7 months · c411.org",
            "ratio 0.04 · seeded 3 days · lantern.example",
        ])
        // The shortest even when it isn't the newest: an older torrent paused for months has seeded less.
        let paused = try list(#"""
        {"items":[{"id":"p","title":"Up (2009)","sizeBytes":1,"why":"notInLibrary","torrents":[
          {"hash":"p","name":"Up","ratio":0.2,"seedingSeconds":86400},
          {"hash":"q","name":"Up.mkv","ratio":0.9,"seedingSeconds":864000}
        ]}],"sizeBytes":1,"unavailable":[]}
        """#)
        #expect(paused.items[0].seedTime == 86_400)
        // A Quai Home from before seed times: none shown, nothing else changes.
        #expect(seeding.items[1].seedTime == nil)
        #expect(seeding.items[1].torrents.map { $0.detail(locale: english) } == ["ratio 1.00"])
    }

    @Test func aSeedTimeIsSaidToTheUnitThatMatters() {
        let hour = 3600.0, day = 24 * hour
        #expect(Format.duration(0) == "less than an hour")
        #expect(Format.duration(-5, short: true) == "< 1 h")
        #expect(Format.duration(hour) == "1 hour")
        #expect(Format.duration(5 * hour, short: true) == "5 h")
        #expect(Format.duration(day) == "1 day")
        #expect(Format.duration(41 * day) == "41 days")
        #expect(Format.duration(59 * day, short: true) == "59 d")
        #expect(Format.duration(60 * day) == "2 months")
        #expect(Format.duration(210 * day, short: true) == "7 mo")
        #expect(Format.duration(365 * day) == "1 year")
        #expect(Format.duration(460 * day) == "1 year 3 months")
        #expect(Format.duration(800 * day, short: true) == "2 y 2 mo")
        // Past Int's range, capped rather than trapped.
        #expect(Format.duration(.greatestFiniteMagnitude).contains("year"))
    }

    @Test func whatComesBackIsSaidWithHowManyTitles() throws {
        let one = try list(#"{"items":[{"id":"a","title":"Up (2009)","sizeBytes":1,"why":"notInLibrary","torrents":[]}],"sizeBytes":1,"unavailable":[]}"#)
        #expect(one.titlesText == "1 title")
        #expect(try list(#"{"items":[],"sizeBytes":0,"unavailable":[]}"#).titlesText == "0 titles")
    }

    @Test func aTitleHasItsPosterOrTheSymbolOfWhatItIs() throws {
        let seeding = try list(#"""
        {"items":[
          {"id":"a","title":"About Time (2013)","posterUrl":"https://image.tmdb.org/t/p/original/about.jpg","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"a","name":"About.Time.2013.mkv","ratio":1}]},
          {"id":"b","title":"Andor · Season 1","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"b","name":"Andor.S01","ratio":1}]}
        ],"sizeBytes":2,"unavailable":[]}
        """#)
        #expect(PosterSize.small.url(seeding.items[0].posterUrl)?.absoluteString == "https://image.tmdb.org/t/p/w185/about.jpg")
        #expect(seeding.items.map(\.symbol) == ["film", "tv"])
        #expect(seeding.items[1].posterUrl == nil)
    }

    @Test func selectAllTicksEveryTitleThenNone() throws {
        let titles = try list(#"""
        {"items":[
          {"id":"a","title":"Andor · Season 1","posterUrl":"https://image.tmdb.org/t/p/original/andor.jpg","sizeBytes":30,"why":"notInLibrary","torrents":[]},
          {"id":"b","title":"Andor · Season 2","posterUrl":"https://image.tmdb.org/t/p/original/andor.jpg","sizeBytes":20,"why":"notInLibrary","torrents":[]},
          {"id":"c","title":"Up (2009)","sizeBytes":1,"why":"notInLibrary","torrents":[]}
        ],"sizeBytes":51,"unavailable":[]}
        """#).items
        #expect(titles.allPickedOrNone(after: []) == ["a", "b", "c"])
        #expect(titles.allPickedOrNone(after: ["b"]) == ["a", "b", "c"])
        #expect(titles.allPickedOrNone(after: ["a", "b", "c"]) == [])
        // One ticked, then gone at a refresh: it neither holds "all" back nor stands for another.
        #expect(titles.allPickedOrNone(after: ["a", "b", "c", "gone"]) == [])
        #expect(titles.allPickedOrNone(after: ["a", "b", "gone"]) == ["a", "b", "c"])
        #expect(titles.sizeBytes == 51)
        #expect([SeedingOnlyTitle]().sizeBytes == 0)
        #expect([SeedingOnlyTitle]().allPickedOrNone(after: ["gone"]) == [])
    }

    @Test func thePostersAreShownOnceEachInTheListsOrder() throws {
        let titles = try list(#"""
        {"items":[
          {"id":"a","title":"Andor · Season 1","posterUrl":"https://example.org/andor.jpg","sizeBytes":3,"why":"notInLibrary","torrents":[]},
          {"id":"b","title":"Up (2009)","sizeBytes":2,"why":"notInLibrary","torrents":[]},
          {"id":"c","title":"Andor · Season 2","posterUrl":"https://example.org/andor.jpg","sizeBytes":1,"why":"notInLibrary","torrents":[]},
          {"id":"d","title":"About Time (2013)","posterUrl":"https://example.org/about.jpg","sizeBytes":1,"why":"notInLibrary","torrents":[]}
        ],"sizeBytes":7,"unavailable":[]}
        """#).items
        #expect(titles.eachPosterOnce.map(\.id) == ["a", "d"])
        #expect([SeedingOnlyTitle]().eachPosterOnce.isEmpty)
    }

    @Test func theSheetSaysWhenQuaiHomeLastChecked() throws {
        let checked = try list(#"{"items":[],"sizeBytes":0,"unavailable":[],"checkedAt":1765180800000}"#)
        let checkedAt = Date(timeIntervalSince1970: 1_765_180_800)
        #expect(checked.checkedText(now: checkedAt.addingTimeInterval(4 * 60), locale: english) == "Checked 4 minutes ago")
        // The Quai Home clock a little ahead: not a check to come.
        #expect(checked.checkedText(now: checkedAt.addingTimeInterval(-5), locale: english) == "Checked now")
        // A Quai Home from before it doesn't say.
        #expect(try list(#"{"items":[],"sizeBytes":0,"unavailable":[]}"#).checkedText() == nil)
    }

    @Test func theConfirmationNamesEveryTorrentThatGoes() throws {
        let seeding = try list(#"""
        {"items":[
          {"id":"a","title":"Love Hard (2021)","sizeBytes":1,"why":"notInLibrary","torrents":[
            {"hash":"a","name":"Love Hard.mkv","ratio":0},
            {"hash":"b","name":"Love.Hard.2021.MULTI.1080p.mkv","ratio":1}
          ]},
          {"id":"c","title":"Up (2009)","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"c","name":"Up (2009)","ratio":1}]}
        ],"sizeBytes":2,"unavailable":[]}
        """#)
        #expect(seeding.items.goingNames() == "Love Hard.mkv\nLove.Hard.2021.MULTI.1080p.mkv\nUp (2009)")
        #expect(seeding.items.goingNames(limit: 1) == "Love Hard.mkv\nand 2 more")
        #expect([SeedingOnlyTitle]().goingNames() == "")
    }

    @Test func aMissingServiceIsSaidWhyNothingOrLessIsListed() throws {
        let unsure = try list(#"{"items":[],"sizeBytes":0,"unavailable":["radarr","cleanuparr"]}"#)
        #expect(unsure.note == "Radarr didn't answer: nothing is listed, Quai can't be sure what the library holds. Tap Refresh to try again.")
        let seedbox = try list(#"{"items":[],"sizeBytes":0,"unavailable":["qbittorrent"],"unavailableNames":["Seedbox"]}"#)
        #expect(seedbox.note == "Seedbox didn't answer: nothing is listed, Quai can't be sure what the library holds. Tap Refresh to try again.")
        let lessSure = try list(#"{"items":[],"sizeBytes":0,"unavailable":["cleanuparr"]}"#)
        #expect(lessSure.note == "Cleanuparr didn't answer: what it found unlinked may be missing.")
    }

    @Test func aSilentServiceKeepsTheTitlesOfTheCheckBeforeSayingSinceWhen() throws {
        let kept = try list(#"""
        {"items":[{"id":"c","title":"Up (2009)","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"c","name":"Up (2009)","ratio":1}]}],
         "sizeBytes":1,"unavailable":["radarr"],"unavailableSince":[{"service":"radarr","since":1800000000}]}
        """#)
        let time = Date(timeIntervalSince1970: 1_800_000_000).formatted(date: .omitted, time: .shortened)
        #expect(kept.note == "Radarr didn't answer since \(time): the titles are as they were then. Tap Refresh to try again.")
    }
}

/// A removal Quai Home refuses because one of its titles left the list while the sheet was open.
@MainActor struct FreeUpSpaceRemovalTests {
    /// A Quai Home that no longer lists "Up": it refuses a removal naming it, and nothing goes.
    private final class Home: ClientTransport, @unchecked Sendable {
        var refusal = (status: HTTPResponse.Status.notFound, body: #"{"_tag":"NotFound"}"#)
        var reads = 0

        func send(_: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            let json: HTTPFields = [.contentType: "application/json"]
            if operationID == "removeSeedingOnly" {
                return (HTTPResponse(status: refusal.status, headerFields: json), HTTPBody(refusal.body))
            }
            reads += 1
            let list = #"{"items":[{"id":"a","title":"Andor","sizeBytes":1,"why":"notInLibrary","torrents":[]}],"sizeBytes":1,"unavailable":[]}"#
            return (HTTPResponse(status: .ok, headerFields: json), HTTPBody(list))
        }
    }

    private let home = Home()

    private func paired() -> Connection {
        let session = ServerSession(token: "julie", urls: [URL(string: "http://quai")!])
        let client = Client(serverURL: session.urls[0], transport: home, middlewares: [QuaiErrorsMiddleware()])
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        return Connection(session: session, client: client, lastReadRoot: root)
    }

    @Test func aTitleGoneSinceReadsTheListAgainAndSaysToTryAgain() async {
        let connection = paired()
        await #expect(throws: ConnectionError.refused("A title left the list in the meantime, so nothing was removed. The list is up to date now: try again.")) {
            try await connection.removeSeedingOnly(["a", "up"])
        }
        // Without "Up": what stays ticked can go at the next try.
        #expect(connection.seedingOnly?.items.map(\.id) == ["a"])
    }

    @Test func anotherRefusalLeavesTheListAsItIs() async {
        home.refusal = (.badGateway, #"{"_tag":"FreeUpSpaceFailed","message":"qBittorrent refused"}"#)
        let connection = paired()
        await #expect(throws: (any Error).self) { try await connection.removeSeedingOnly(["a"]) }
        #expect(home.reads == 0)
    }
}
