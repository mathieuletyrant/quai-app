import Foundation
import Testing
@testable import Quai

/// What Delete's confirmation says.
struct DeleteTitleTests {
    private func deletion(_ fields: String, torrents: Int = 0, seerr: Bool = true) throws -> TitleDeletion {
        let list = (0..<torrents).map { #"{"torrent":{"hash":"\#($0)","name":"t","ratio":1},"seasons":[]}"# }
        let json = #"{"title":"Dune","torrents":[\#(list.joined(separator: ","))],"seerr":\#(seerr),\#(fields)}"#
        return try JSONDecoder().decode(TitleDeletion.self, from: Data(json.utf8))
    }

    @Test func freeUpSpaceIsOnlyPromisedWhenTheTorrentsAloneKeepTheFiles() throws {
        func note(_ spaceBack: String, size: Int = 100) throws -> String {
            try deletion(
                #""kind":"movie","sizeBytes":\#(size),"torrentsCanGo":true,"othersMaySeed":false,"nextSeasons":false\#(spaceBack)"#,
                torrents: 1
            ).leaveSeedingNote
        }
        let later = "Remove them later in Free up space"
        let kept = "Its torrents keep their files"
        // Hardlinked, then copied.
        #expect(try note(#","spaceBack":{"leaveSeeding":0,"withTorrents":100}"#) == later)
        #expect(try note(#","spaceBack":{"leaveSeeding":100,"withTorrents":200}"#) == later)
        // Another copy somewhere, for all of it or a part; not sure; no file.
        #expect(try note(#","spaceBack":{"leaveSeeding":0,"withTorrents":0}"#) == kept)
        #expect(try note(#","spaceBack":{"leaveSeeding":0,"withTorrents":60}"#) == kept)
        #expect(try note("") == kept)
        #expect(try note(#","spaceBack":{"leaveSeeding":0,"withTorrents":0}"#, size: 0) == kept)
    }

    @Test func theConfirmationOpensWholeWhenTheButtonWouldHideSomething() throws {
        func more(nextSeasons: Bool = false, othersMaySeed: Bool = false, torrents: Int = 0) throws -> Bool {
            let fields = #""kind":"series","sizeBytes":1,"torrentsCanGo":true,"othersMaySeed":\#(othersMaySeed),"nextSeasons":\#(nextSeasons)"#
            return try deletion(fields, torrents: torrents).hasMoreToRead
        }
        #expect(try !more())
        #expect(try more(nextSeasons: true))
        #expect(try more(othersMaySeed: true))
        #expect(try more(torrents: 1))
    }

    @Test func seerrIsOnlyNamedWhenTheHomeHasIt() throws {
        let fields = #""kind":"movie","sizeBytes":0,"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#
        #expect(try deletion(fields).fates(keeping: false).map(\.place) == ["Library files", "Radarr", "Seerr"])
        #expect(try deletion(fields, seerr: false).fates(keeping: false).map(\.place) == ["Library files", "Radarr"])
    }

    @Test func aTitleKeptInSeerrStaysThereAlone() throws {
        func outcomes(_ kind: String) throws -> [String] {
            let fields = #""kind":"\#(kind)","sizeBytes":0,"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#
            return try deletion(fields).fates(keeping: false, keepingInSeerr: true).map(\.outcome)
        }
        #expect(try outcomes("movie") == ["None", "Will be removed", "Stays"])
        #expect(try outcomes("series") == ["None", "Will be removed", "Stays"])
    }

    @Test func onlyATitleWithFilesCanStayInSeerr() throws {
        func canStay(size: Int, seerr: Bool = true) throws -> Bool {
            try deletion(#""kind":"movie","sizeBytes":\#(size),"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#, seerr: seerr).canStayInSeerr
        }
        #expect(try canStay(size: 1))
        #expect(try !canStay(size: 0))
        #expect(try !canStay(size: 1, seerr: false))
    }

    @Test func aQuaiHomeFromBeforeKeepsNoDeletedTitleInSeerr() {
        #expect(!WhatsNew.home("3.61.0", has: WhatsNew.keepInSeerrHome))
        #expect(WhatsNew.home(WhatsNew.keepInSeerrHome, has: WhatsNew.keepInSeerrHome))
    }

    @Test func aHardlinkedMovieGivesNothingBackWhileItsTorrentsSeed() throws {
        let movie = try deletion(
            #""kind":"movie","sizeBytes":18000000000,"torrentsCanGo":true,"othersMaySeed":false,"nextSeasons":false,"spaceBack":{"leaveSeeding":0,"withTorrents":18000000000}"#,
            torrents: 2
        )
        let size = Format.bytes(18_000_000_000)
        #expect(movie.asksAboutTorrents)
        #expect(movie.leaveSeedingBack == "0 GB")
        #expect(movie.withTorrentsBack == size)
        #expect(movie.torrentsNotes.isEmpty)
        let fates = movie.fates(keeping: false)
        #expect(fates.map(\.place) == ["Library files", "Radarr", "Seerr"])
        #expect(fates.map(\.outcome) == ["\(size) will be deleted", "Will be removed", "Will be removed, requests too"])
    }

    @Test func noSpaceIsPromisedWhenQuaiIsntSure() throws {
        let series = try deletion(
            #""kind":"series","sizeBytes":0,"torrentsCanGo":true,"othersMaySeed":true,"nextSeasons":true"#,
            torrents: 1
        )
        #expect(series.leaveSeedingBack == nil)
        #expect(series.withTorrentsBack == nil)
        #expect(series.torrentsNotes == ["Quai can't tell whether other torrents seed its files too: any that do stay."])
        let kept = series.fates(keeping: true)
        #expect(kept.map(\.outcome) == ["None", "Stays for next seasons", "Stays"])
        #expect(kept.allSatisfy { !$0.goes })
    }

    @Test func aSeasonLeavesItsSeriesWhereItIs() throws {
        let pack = #"{"torrent":{"hash":"p","name":"S01-S02","ratio":1},"seasons":[1,2]}"#
        let fields = #""kind":"series","season":1,"sizeBytes":12000000000,"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#
        let season = try deletion(fields + #","staying":[\#(pack)]"#, seerr: false)
        #expect(season.deleteLabel == "Delete season")
        let fates = season.fates(keeping: false)
        #expect(fates.map(\.place) == ["Library files", "Sonarr"])
        #expect(fates.map(\.outcome) == ["\(Format.bytes(12_000_000_000)) will be deleted", "Season 1 not monitored"])
        #expect(fates.map(\.goes) == [true, false])
        // A pack that keeps seeding is worth reading before the button.
        #expect(season.packsStaying.map(\.torrent.hash) == ["p"])
        #expect(season.hasMoreToRead)
        #expect(try !deletion(fields, seerr: false).hasMoreToRead)
        #expect(try deletion(fields.replacingOccurrences(of: #""season":1"#, with: #""season":0"#), seerr: false)
            .fates(keeping: false).last?.outcome == "Specials not monitored")
        // A whole series keeps its own words.
        #expect(try deletion(#""kind":"series","sizeBytes":1,"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#).deleteLabel == "Delete series")
    }

    @Test func noTorrentFoundIsSaid() throws {
        let movie = try deletion(#""kind":"movie","sizeBytes":1,"torrentsCanGo":false,"othersMaySeed":true,"nextSeasons":false"#)
        #expect(movie.torrentsNotes == ["0 torrents found. Any Quai missed keeps seeding."])
    }

    @Test func noChoiceWithoutTorrentsOrWhenTheirClientDeletesNoFile() throws {
        let none = #""kind":"movie","sizeBytes":1,"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#
        #expect(try !deletion(none).asksAboutTorrents)
        #expect(try deletion(none).torrentsNotes.isEmpty)
        #expect(try !deletion(none, torrents: 1).asksAboutTorrents)
        #expect(try deletion(none, torrents: 1).torrentsNotes == ["They keep seeding: their download client can't delete a torrent's files."])
    }
}
