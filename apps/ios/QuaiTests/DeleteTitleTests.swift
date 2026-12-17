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
        #expect(movie.leaveSeedingBack == "0 GB")
        #expect(movie.withTorrentsBack == size)
        #expect(movie.torrentsNotes.isEmpty)
        let fates = movie.fates(keeping: false, seerr: true)
        #expect(fates.map(\.place) == ["Files", "Radarr", "Seerr"])
        #expect(fates.map(\.outcome) == ["\(size) deleted", "Removed", "Removed, with every request"])
        #expect(movie.fates(keeping: false, seerr: false).map(\.place) == ["Files", "Radarr"])
    }

    @Test func noSpaceIsPromisedWhenQuaiIsntSure() throws {
        let series = try deletion(
            #""kind":"series","sizeBytes":0,"torrentsCanGo":true,"othersMaySeed":true,"nextSeasons":true"#,
            torrents: 1
        )
        #expect(series.leaveSeedingBack == nil)
        #expect(series.withTorrentsBack == nil)
        #expect(series.torrentsNotes == ["Quai can't tell whether other torrents seed its files too: any that do stay."])
        let kept = series.fates(keeping: true, seerr: true)
        #expect(kept.map(\.outcome) == ["None", "Kept for next seasons", "Kept"])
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
