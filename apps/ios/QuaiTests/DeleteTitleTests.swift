import Foundation
import Testing
@testable import Quai

/// What Delete's confirmation says.
struct DeleteTitleTests {
    private func deletion(_ fields: String, torrents: Int = 0) throws -> TitleDeletion {
        let list = (0..<torrents).map { #"{"torrent":{"hash":"\#($0)","name":"t","ratio":1},"seasons":[]}"# }
        let json = #"{"title":"Dune","torrents":[\#(list.joined(separator: ","))],\#(fields)}"#
        return try JSONDecoder().decode(TitleDeletion.self, from: Data(json.utf8))
    }

    @Test func aHardlinkedMovieGivesNothingBackWhileItsTorrentsSeed() throws {
        let movie = try deletion(
            #""kind":"movie","sizeBytes":18000000000,"torrentsCanGo":true,"othersMaySeed":false,"nextSeasons":false,"spaceBack":{"leaveSeeding":0,"withTorrents":18000000000}"#,
            torrents: 2
        )
        let size = Format.bytes(18_000_000_000)
        #expect(movie.asksAboutTorrents)
        #expect(movie.leaveSeedingNote == "No space back while they seed")
        #expect(movie.withTorrentsNote == "\(size) back · their ratio and seed time stop there")
        #expect(movie.torrentsNotes.isEmpty)
        #expect(movie.summary(keeping: false, seerr: true) == "It leaves Radarr with its files (\(size)), and Seerr with everyone's requests for it.")
        #expect(movie.summary(keeping: false, seerr: false) == "It leaves Radarr with its files (\(size)).")
    }

    @Test func noSpaceIsPromisedWhenQuaiIsntSure() throws {
        let series = try deletion(
            #""kind":"series","sizeBytes":0,"torrentsCanGo":true,"othersMaySeed":true,"nextSeasons":true"#,
            torrents: 1
        )
        #expect(series.leaveSeedingNote == nil)
        #expect(series.withTorrentsNote == "Their ratio and seed time stop there")
        #expect(series.torrentsNotes == ["Quai can't tell whether other torrents seed its files too: any that do stay."])
        #expect(series.summary(keeping: true, seerr: true).hasPrefix("It has no file to delete. The series stays there"))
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
