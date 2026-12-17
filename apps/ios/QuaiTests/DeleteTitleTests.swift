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

    @Test func seerrIsOnlyNamedWhenTheHomeHasIt() throws {
        let fields = #""kind":"movie","sizeBytes":0,"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#
        #expect(try deletion(fields).fates(keeping: false).map(\.place) == ["Library files", "Radarr", "Seerr"])
        #expect(try deletion(fields, seerr: false).fates(keeping: false).map(\.place) == ["Library files", "Radarr"])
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

    @Test func noTorrentFoundIsSaid() throws {
        let movie = try deletion(#""kind":"movie","sizeBytes":1,"torrentsCanGo":false,"othersMaySeed":true,"nextSeasons":false"#)
        #expect(movie.torrentsNotes == ["0 torrents: Quai found none seeding its files. One it can't tie to this title would stay."])
    }

    @Test func noChoiceWithoutTorrentsOrWhenTheirClientDeletesNoFile() throws {
        let none = #""kind":"movie","sizeBytes":1,"torrentsCanGo":false,"othersMaySeed":false,"nextSeasons":false"#
        #expect(try !deletion(none).asksAboutTorrents)
        #expect(try deletion(none).torrentsNotes.isEmpty)
        #expect(try !deletion(none, torrents: 1).asksAboutTorrents)
        #expect(try deletion(none, torrents: 1).torrentsNotes == ["They keep seeding: their download client can't delete a torrent's files."])
    }
}
