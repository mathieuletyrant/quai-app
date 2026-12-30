import Foundation
import Testing
@testable import Quai

/// A title's torrents, as its page shows them.
struct TitleTorrentsTests {
    private let english = Locale(identifier: "en_US")

    private func read(_ json: String) throws -> TitleTorrents {
        try JSONDecoder().decode(TitleTorrents.self, from: Data(json.utf8))
    }

    @Test func eachTorrentOfASeriesSaysItsSeasons() throws {
        let title = try read(#"""
        {"torrents":[
          {"torrent":{"hash":"a","name":"Harbor.S02","ratio":0.91,"tracker":"aurora.example","seedingSeconds":1036800},"seasons":[2]},
          {"torrent":{"hash":"p","name":"Harbor.Pack","ratio":1.2},"seasons":[0,1,2]},
          {"torrent":{"hash":"m","name":"A.Movie","ratio":1},"seasons":[]}
        ],"unavailable":[]}
        """#)
        #expect(title.torrents.map { $0.seasonsLabel(locale: english) } == ["Season 2", "Season 1, Season 2, and Specials", nil])
        #expect(title.unavailableLine == nil)
    }

    @Test func noneIsSaidOnlyWhenEveryDownloadClientAnswered() throws {
        let none = try read(#"{"torrents":[],"unavailable":[]}"#)
        #expect(none.shown(hasSeedingClient: true)?.isEmpty == true)
        #expect(none.shown(hasSeedingClient: false) == nil)
        #expect(try read(#"{"torrents":[],"unavailable":["deluge"]}"#).shown(hasSeedingClient: true) == nil)
        let one = try read(#"{"torrents":[{"torrent":{"hash":"a","name":"A","ratio":1},"seasons":[]}],"unavailable":["deluge"]}"#)
        #expect(one.shown(hasSeedingClient: true)?.count == 1)
    }

    @Test func aDownloadClientThatDidntAnswerIsSaid() throws {
        #expect(try read(#"{"torrents":[],"unavailable":["deluge"]}"#).unavailableLine
            == "Deluge didn't answer: the torrents it has aren't shown.")
        #expect(try read(#"{"torrents":[],"unavailable":["qbittorrent","deluge"]}"#).unavailableLine
            == "qBittorrent, Deluge didn't answer: the torrents they have aren't shown.")
        #expect(try read(#"{"torrents":[],"unavailable":["qbittorrent"],"unavailableNames":["Seedbox"]}"#).unavailableLine
            == "Seedbox didn't answer: the torrents it has aren't shown.")
    }
}
