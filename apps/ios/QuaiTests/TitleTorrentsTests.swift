import Foundation
import Testing
@testable import Quai

/// A title's torrents, as its page shows them.
struct TitleTorrentsTests {
    private let english = Locale(identifier: "en_US")

    private func read(_ json: String) throws -> TitleTorrents {
        try JSONDecoder().decode(TitleTorrents.self, from: Data(json.utf8))
    }

    @Test func aSeasonShowsItsTorrentsAndThePacksThatHoldIt() throws {
        let title = try read(#"""
        {"torrents":[
          {"torrent":{"hash":"a","name":"Harbor.S02","ratio":0.91,"tracker":"aurora.example","seedingSeconds":1036800},"seasons":[2]},
          {"torrent":{"hash":"p","name":"Harbor.Pack","ratio":1.2},"seasons":[0,1,2]}
        ],"unavailable":[]}
        """#)
        #expect(title.of(season: 2).map(\.torrent.hash) == ["a", "p"])
        #expect(title.of(season: 1).map(\.torrent.hash) == ["p"])
        #expect(title.of(season: 3).isEmpty)
        #expect(title.torrents[0].alsoHolds(besides: 2, locale: english) == nil)
        #expect(title.torrents[1].alsoHolds(besides: 2, locale: english) == "Also holds Season 1 and Specials")
        #expect(title.unavailableLine == nil)
    }

    @Test func noneFoundIsZeroOnlyWhenEveryDownloadClientAnswered() throws {
        let none = try read(#"{"torrents":[],"unavailable":[]}"#)
        #expect(none.shown([], hasDownloadClient: true)?.isEmpty == true)
        #expect(none.shown([], hasDownloadClient: false) == nil)
        #expect(try read(#"{"torrents":[],"unavailable":["deluge"]}"#).shown([], hasDownloadClient: true) == nil)
        let one = try read(#"{"torrents":[{"torrent":{"hash":"a","name":"A","ratio":1},"seasons":[]}],"unavailable":["deluge"]}"#)
        #expect(one.shown(one.torrents, hasDownloadClient: true)?.count == 1)
    }

    @Test func aDownloadClientThatDidntAnswerIsSaid() throws {
        #expect(try read(#"{"torrents":[],"unavailable":["deluge"]}"#).unavailableLine
            == "Deluge didn't answer: the torrents it has aren't shown.")
        #expect(try read(#"{"torrents":[],"unavailable":["qbittorrent","deluge"]}"#).unavailableLine
            == "qBittorrent, Deluge didn't answer: the torrents they have aren't shown.")
    }
}
