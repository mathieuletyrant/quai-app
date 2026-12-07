import Foundation
import Testing
@testable import Quai

/// Free up space's rows: where a title's torrents seed, and what the sheet says when a service is missing.
struct FreeUpSpaceTests {
    private let english = Locale(identifier: "en_US")

    private func list(_ json: String) throws -> Components.Schemas.SeedingOnly {
        try JSONDecoder().decode(Components.Schemas.SeedingOnly.self, from: Data(json.utf8))
    }

    @Test func aTitleSaysItsTrackersOnceItsBestRatioAndWhyWhenNotSimplyGone() throws {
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
        #expect(seeding.items[0].detail(locale: english) == "tracker.c411.org · ratio 0.53 · 2 torrents")
        #expect(seeding.items[1].detail(locale: english) == "theoldschool.cc · ratio 1.65 · 2 torrents · Cleanuparr found it unlinked")
        #expect(seeding.items[2].detail(locale: english) == "ratio 2.00 · in the library without a file")
        #expect(seeding.note == nil)
    }

    @Test func aMissingServiceIsSaidWhyNothingOrLessIsListed() throws {
        let unsure = try list(#"{"items":[],"sizeBytes":0,"unavailable":["radarr","cleanuparr"]}"#)
        #expect(unsure.note == "Radarr didn't answer: nothing is listed, Quai can't be sure what the library holds. Pull to try again.")
        let lessSure = try list(#"{"items":[],"sizeBytes":0,"unavailable":["cleanuparr"]}"#)
        #expect(lessSure.note == "Cleanuparr didn't answer: what it found unlinked may be missing.")
    }
}
