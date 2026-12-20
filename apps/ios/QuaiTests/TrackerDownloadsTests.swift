import Foundation
import SwiftUI
import Testing
@testable import Quai

/// Each tracker's downloads (GLOSSARY: Tracker downloads): the Trackers screen, a tracker's page and the tile.
struct TrackerDownloadsTests {
    private let english = Locale(identifier: "en_US")
    private let gb = 1_000_000_000.0
    private let day = 86_400_000.0

    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }

    /// A download added `at` (epoch milliseconds) of this standing.
    private func download(
        _ hash: String,
        at: Double = 0,
        standing: String = "belowOne",
        size: Double = 10,
        toUpload: Double = 0,
        ratio: Double? = 0.5,
        effect: Double? = nil
    ) throws -> TrackerDownload {
        let ratioField = ratio.map { #""ratio":\#($0),"# } ?? ""
        let effectField = effect.map { #""ratioEffect":\#($0),"# } ?? ""
        let json = #"{"hash":"\#(hash)","name":"\#(hash)","addedAt":\#(at),"sizeBytes":\#(size * gb),"downloadedBytes":\#(size * gb),"uploadedBytes":0,"standing":"\#(standing)",\#(ratioField)\#(effectField)"toUploadBytes":\#(toUpload * gb)}"#
        return try JSONDecoder().decode(TrackerDownload.self, from: Data(json.utf8))
    }

    private func trackers(_ json: String) throws -> Components.Schemas.Trackers {
        try JSONDecoder().decode(Components.Schemas.Trackers.self, from: Data(json.utf8))
    }

    @Test func aTrackersDownloadsAreDecodedWithTheirStandingAndEffect() throws {
        let answer = try trackers(#"""
        {"period":"30d","trackers":[{"tracker":"c411","name":"C411","readings":[],"downloads":[
          {"hash":"a","name":"Sintel","addedAt":0,"sizeBytes":8e9,"downloadedBytes":8e9,"uploadedBytes":2e9,
           "standing":"belowOne","ratio":0.25,"toUploadBytes":6e9,"ratioEffect":-0.021}]}]}
        """#)
        let sintel = try #require(answer.trackers.first?.downloads?.first)
        #expect(sintel.standing == .belowOne)
        #expect(sintel.ratioText(locale: english) == "0.25")
        #expect(sintel.effectText(locale: english) == "−0.02")
        #expect(sintel.tick.color == Palette.toFix)
        // Free: no ratio of its own, and none at all without the tracker's count.
        let free = try download("f", standing: "free", ratio: nil)
        #expect(free.ratioText(locale: english) == "Free")
        #expect(free.effectText(locale: english) == nil)
        #expect(free.standing.color == Palette.tertiaryText)
    }

    @Test func aSmallRatioEffectStillShows() {
        #expect(RatioEffect.text(-0.034, locale: english) == "−0.03")
        #expect(RatioEffect.text(-0.0012, locale: english) == "−0.001")
        #expect(RatioEffect.text(0.02, locale: english) == "+0.02")
    }

    @Test func toUploadSaysWhatIsOwedAllAtOneOrNothing() throws {
        let owing = try [download("a", toUpload: 12), download("b", toUpload: 3.5)]
        #expect(owing.toUploadBytes == 15.5 * gb)
        #expect(owing.toUploadLine == "\(Format.bytes(15.5 * gb)) to upload")
        #expect(try [download("a", standing: "oneOrMore", ratio: 1.2)].toUploadLine == "All at 1 or more")
        // Free ones only, or none: nothing to say.
        #expect(try [download("f", standing: "free", ratio: nil)].toUploadLine == nil)
        #expect([TrackerDownload]().toUploadLine == nil)
    }

    @Test func loweredMostTakesTheFiveLowestEffects() throws {
        let downloads = try (1...7).map { try download("d\($0)", effect: -Double($0) / 100) }
            + [download("up", effect: 0.01), download("unknown")]
        #expect(downloads.loweredMost().map(\.hash) == ["d7", "d6", "d5", "d4", "d3"])
        #expect(downloads.loweredMost(2).map(\.hash) == ["d7", "d6"])
        #expect(try [download("up", effect: 0.01), download("unknown")].loweredMost().isEmpty)
    }

    @Test func eachStandingHasItsOwnOrder() throws {
        let downloads = try [
            download("owesLittle", toUpload: 1),
            download("owesMuch", toUpload: 9),
            download("low", standing: "oneOrMore", ratio: 1.1),
            download("high", standing: "oneOrMore", ratio: 3),
            download("small", standing: "free", size: 1, ratio: nil),
            download("large", standing: "free", size: 40, ratio: nil),
        ]
        #expect(downloads.of(.belowOne).map(\.hash) == ["owesMuch", "owesLittle"])
        #expect(downloads.of(.oneOrMore).map(\.hash) == ["high", "low"])
        #expect(downloads.of(.free).map(\.hash) == ["large", "small"])
    }

    @Test func aDaysDownloadsAreThoseOfItsCalendarDay() throws {
        let morning = try download("morning", at: 2 * day + 3_600_000)
        let evening = try download("evening", at: 2 * day + 20 * 3_600_000)
        let dayBefore = try download("before", at: 2 * day - 1)
        let picked = [morning, dayBefore, evening].sameDay(as: morning, calendar: utc)
        #expect(picked.map(\.hash) == ["evening", "morning"])
    }

    @Test func theScreenOffersOnlyTheMeasuresWithSomethingToSay() throws {
        let everything = try trackers(#"""
        {"period":"30d","trackers":[{"tracker":"c411","name":"C411","bonusPoints":10,"readings":[{"at":0,"ratio":2}],"downloads":[]}],
         "otherIndexers":[{"id":4,"name":"Projector","downloads":[{"hash":"p","name":"p","addedAt":0,"sizeBytes":1,"downloadedBytes":1,"uploadedBytes":0,"standing":"belowOne","toUploadBytes":1}]},
                          {"id":5,"name":"Nitrate","downloads":[]},{"id":6,"name":"Harbour"}]}
        """#)
        #expect(everything.countsDownloads)
        #expect(everything.measures == [.downloads, .ratio, .bonusPoints])
        // A private indexer with downloads is a line of its own; the others stay under the lines.
        #expect(everything.entries.map(\.id) == ["tracker-c411", "indexer-4"])
        #expect(everything.othersWithoutDownloads.map(\.name) == ["Nitrate", "Harbour"])
        #expect(everything.entry("indexer-4")?.name == "Projector")
        #expect(everything.entry("indexer-5") == nil)
        // No download client: no Downloads; no tracker giving points: no Bonus points.
        let ratioOnly = try trackers(#"{"period":"30d","trackers":[{"tracker":"c411","name":"C411","readings":[{"at":0,"ratio":2}]}]}"#)
        #expect(!ratioOnly.countsDownloads)
        #expect(ratioOnly.measures == [.ratio])
        // No tracker followed, a client counted: Downloads alone.
        let downloadsOnly = try trackers(#"{"period":"30d","trackers":[],"otherIndexers":[{"id":4,"name":"Projector","downloads":[]}]}"#)
        #expect(downloadsOnly.measures == [.downloads])
        #expect(downloadsOnly.entries.isEmpty)
        #expect(try trackers(#"{"period":"30d","trackers":[]}"#).measures.isEmpty)
    }

    @Test func theRatiosChangeOnADownloadsDay() throws {
        let readings = [(0.0, 2.0), (day + 3_600_000, 1.98), (day + 20 * 3_600_000, 1.95), (2 * day + 1, 1.96)]
            .map { #"{"at":\#($0.0),"ratio":\#($0.1)}"# }
        let tracker = try JSONDecoder().decode(
            TrackerRatio.self,
            from: Data(#"{"tracker":"c411","name":"C411","readings":[\#(readings.joined(separator: ","))]}"#.utf8)
        )
        let change = try #require(tracker.change(onDayOf: Date(timeIntervalSince1970: (day + 10 * 3_600_000) / 1000), calendar: utc))
        #expect(abs(change - -0.05) < 0.0001)
        // A day without a reading after its start: nothing to say.
        #expect(tracker.change(onDayOf: Date(timeIntervalSince1970: 9 * day / 1000), calendar: utc) == nil)
    }

    @Test func theTilesHistogramStacksEachDaysDownloads() throws {
        let now = Date(timeIntervalSince1970: (10 * day + 12 * 3_600_000) / 1000)
        let downloads = try [
            download("today", at: 10 * day + 3_600_000, standing: "oneOrMore", ratio: 1.5),
            download("todayFirst", at: 10 * day),
            download("sixDaysAgo", at: 4 * day, standing: "free", ratio: nil),
            download("tooOld", at: 3 * day),
        ]
        let columns = DownloadsHistogram.columns(downloads, days: 7, now: now, calendar: utc)
        #expect(columns.count == 7)
        #expect(columns.first == [Palette.tertiaryText])
        #expect(columns.last == [Palette.toFix, Palette.ok])
        #expect(columns.dropFirst().dropLast().allSatisfy { $0.isEmpty })
        #expect(DownloadsHistogram.columns([], days: 7, now: now, calendar: utc).allSatisfy { $0.isEmpty })
    }

    @Test func theTilesShowAsChoiceIsKeptByItsName() {
        let kept = KeptShownAs()
        let showAs = TileShowAs(
            Binding(get: { kept.shown }, set: { kept.shown = $0 }),
            label: \.label,
            systemImage: \.systemImage
        )
        #expect(showAs.choices.map(\.label) == ["Downloads", "Ratio"])
        showAs.selection.wrappedValue = "ratio"
        #expect(kept.shown == .ratio)
        // An unknown name keeps the choice.
        showAs.selection.wrappedValue = "bonusPoints"
        #expect(kept.shown == .ratio)
    }

    @Test func thePeriodMenuSaysTheLastDays() {
        #expect(StoragePeriod.week.lastTitle == "Last 7 days")
        #expect(StoragePeriod.month.lastTitle == "Last 30 days")
        #expect(StoragePeriod.allCases.map(\.menuTitle) == ["7 days", "30 days", "Year", "All"])
    }
}

/// Where the tile's choice is kept, as `@AppStorage` keeps it: a binding's closures are Sendable.
private final class KeptShownAs: @unchecked Sendable {
    var shown = TrackersShownAs.downloads
}
