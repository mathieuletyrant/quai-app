import Foundation
import Testing
@testable import Quai

/// Free up space's rows: where a title's torrents seed, and what the sheet says when a service is missing.
struct FreeUpSpaceTests {
    private let english = Locale(identifier: "en_US")

    private func list(_ json: String) throws -> Components.Schemas.SeedingOnly {
        try JSONDecoder().decode(Components.Schemas.SeedingOnly.self, from: Data(json.utf8))
    }

    @Test func aTitleSaysWhereEachOfItsTorrentsSeedsAndWhyWhenNotSimplyGone() throws {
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
        #expect(seeding.items[0].detail(locale: english) == "2 torrents")
        #expect(seeding.items[0].torrents.map { $0.detail(locale: english) } == ["tracker.c411.org · ratio 0.53", "ratio 0.00"])
        #expect(seeding.items[1].detail(locale: english) == "2 torrents · Cleanuparr found it unlinked")
        #expect(seeding.items[2].detail(locale: english) == "ratio 2.00 · in the library without a file")
        #expect(seeding.note == nil)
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

    @Test func aListReadWithoutPostersKeepsThoseAlreadyShown() throws {
        let shown = try list(#"""
        {"items":[
          {"id":"a","title":"About Time (2013)","posterUrl":"https://image.tmdb.org/t/p/original/about.jpg","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"a","name":"About.Time.2013.mkv","ratio":1}]},
          {"id":"gone","title":"Up (2009)","posterUrl":"https://image.tmdb.org/t/p/original/up.jpg","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"gone","name":"Up.2009.mkv","ratio":1}]}
        ],"sizeBytes":2,"unavailable":[]}
        """#)
        let read = try list(#"""
        {"items":[
          {"id":"a","title":"About Time (2013)","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"a","name":"About.Time.2013.mkv","ratio":1}]},
          {"id":"new","title":"Andor · Season 1","sizeBytes":1,"why":"notInLibrary","torrents":[{"hash":"new","name":"Andor.S01","ratio":1}]}
        ],"sizeBytes":2,"unavailable":[]}
        """#)
        let kept = read.keepingPosters(of: shown)
        #expect(kept.items.map(\.id) == ["a", "new"])
        #expect(kept.items.map(\.posterUrl) == ["https://image.tmdb.org/t/p/original/about.jpg", nil])
        #expect(read.keepingPosters(of: nil).items.map(\.posterUrl) == [nil, nil])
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
        #expect(unsure.note == "Radarr didn't answer: nothing is listed, Quai can't be sure what the library holds. Pull to try again.")
        let lessSure = try list(#"{"items":[],"sizeBytes":0,"unavailable":["cleanuparr"]}"#)
        #expect(lessSure.note == "Cleanuparr didn't answer: what it found unlinked may be missing.")
    }
}
