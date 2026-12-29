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
        standing: String = "owing",
        size: Double = 10,
        toUpload: Double = 0,
        ratio: Double? = 0.5,
        effect: Double? = nil
    ) throws -> TrackerDownload {
        let ratioField = ratio.map { #""ratio":\#($0),"# } ?? ""
        let effectField = effect.map { #""ratioEffect":\#($0),"# } ?? ""
        let json = #"{"hash":"\#(hash)","name":"\#(hash)","addedAt":\#(at),"sizeBytes":\#(size * gb),"downloadedBytes":\#(size * gb),"uploadedBytes":0,"standing":"\#(standing)",\#(ratioField)\#(effectField)"owedBytes":\#(toUpload * gb)}"#
        return try JSONDecoder().decode(TrackerDownload.self, from: Data(json.utf8))
    }

    private func trackers(_ json: String) throws -> Components.Schemas.Trackers {
        try JSONDecoder().decode(Components.Schemas.Trackers.self, from: Data(json.utf8))
    }

    @Test func aTrackersDownloadsAreDecodedWithTheirStandingAndEffect() throws {
        let answer = try trackers(#"""
        {"period":"30d","trackers":[{"tracker":"c411","name":"C411","readings":[],"downloads":[
          {"hash":"a","name":"Sintel","addedAt":0,"sizeBytes":8e9,"downloadedBytes":8e9,"uploadedBytes":2e9,
           "standing":"owing","ratio":0.25,"owedBytes":6e9,"ratioEffect":-0.021}]}]}
        """#)
        let sintel = try #require(answer.trackers.first?.downloads?.first)
        #expect(sintel.standing == .owing)
        #expect(sintel.effectText(locale: english) == "−0.02 ratio")
        #expect(sintel.caption(locale: english, timeZone: .gmt) == "Jan 1 · ↓ \(Format.bytes(8e9)) · ↑ \(Format.bytes(2e9))")
        #expect(sintel.caption(spoken: true, locale: english, timeZone: .gmt) == "Jan 1 · \(Format.bytes(8e9)) down · \(Format.bytes(2e9)) up")
        #expect(sintel.tick.color == Palette.toFix)
        // Free: nothing cost to the ratio.
        let free = try download("f", standing: "free", ratio: nil)
        #expect(free.effectText(locale: english) == nil)
        #expect(free.standing.color == Palette.tertiaryText)
        // It took nothing worth saying: its size, not "Zero kB down".
        #expect(free.caption(locale: english, timeZone: .gmt) == "Jan 1 · \(Format.bytes(10 * gb)) · ↑ \(Format.bytes(0))")
        #expect(free.caption(spoken: true, locale: english, timeZone: .gmt) == "Jan 1 · \(Format.bytes(10 * gb)) · \(Format.bytes(0)) up")
    }

    @Test func theBarFillsUpToARatioOfOne() throws {
        #expect(try download("owing", ratio: 0.25).paidBackShare == 0.25)
        #expect(try download("paid", standing: "paidBack", ratio: 2.4).paidBackShare == 1)
        #expect(try download("none", ratio: 0).paidBackShare == 0)
        // Free: nothing to pay back, full.
        #expect(try download("free", standing: "free", ratio: nil).paidBackShare == 1)
    }

    @Test func aSmallRatioEffectStillShows() {
        #expect(RatioEffect.text(-0.034, locale: english) == "−0.03")
        #expect(RatioEffect.text(-0.0012, locale: english) == "−0.001")
        #expect(RatioEffect.text(0.02, locale: english) == "+0.02")
    }

    @Test func owedSaysWhatIsOwedAllPaidBackOrNothing() throws {
        let owing = try [download("a", toUpload: 12), download("b", toUpload: 3.5)]
        #expect(owing.owedBytes == 15.5 * gb)
        #expect(owing.owedLine == "\(Format.bytes(15.5 * gb)) owed")
        #expect(try [download("a", standing: "paidBack", ratio: 1.2)].owedLine == "All paid back")
        // Free ones only, or none: nothing to say.
        #expect(try [download("f", standing: "free", ratio: nil)].owedLine == nil)
        #expect([TrackerDownload]().owedLine == nil)
    }

    @Test func eachStandingHasItsOwnOrder() throws {
        let downloads = try [
            download("costLittle", toUpload: 9, effect: -0.01),
            download("costMuch", toUpload: 1, effect: -0.06),
            download("unknownOwesLittle", toUpload: 1),
            download("unknownOwesMuch", toUpload: 5),
            download("low", standing: "paidBack", ratio: 1.1, effect: -0.002),
            download("high", standing: "paidBack", ratio: 3, effect: -0.04),
            download("small", standing: "free", size: 1, ratio: nil),
            download("large", standing: "free", size: 40, ratio: nil),
        ]
        // What cost the ratio most first; those Quai can't say after, the most owed first.
        #expect(downloads.of(.owing).map(\.hash) == ["costMuch", "costLittle", "unknownOwesMuch", "unknownOwesLittle"])
        #expect(downloads.of(.paidBack).map(\.hash) == ["high", "low"])
        #expect(downloads.of(.free).map(\.hash) == ["large", "small"])
    }

    @Test func onlyTheStandingsWithDownloadsAreTabs() throws {
        let downloads = try [
            download("paid", standing: "paidBack", ratio: 2),
            download("owing"),
        ]
        #expect(downloads.standings == [.owing, .paidBack])
        // Free has none: the list shows the first that has, owing.
        #expect(downloads.shown(.free) == .owing)
        #expect(downloads.shown(.paidBack) == .paidBack)
        #expect(try [download("alone", standing: "paidBack", ratio: 2)].standings == [.paidBack])
        #expect([TrackerDownload]().standings.isEmpty)
    }

    @Test func theScreenOffersOnlyTheMeasuresWithSomethingToSay() throws {
        let everything = try trackers(#"""
        {"period":"30d","trackers":[{"tracker":"c411","name":"C411","bonusPoints":10,"readings":[{"at":0,"ratio":2}],"downloads":[]}],
         "otherIndexers":[{"id":4,"name":"Projector","downloads":[{"hash":"p","name":"p","addedAt":0,"sizeBytes":1,"downloadedBytes":1,"uploadedBytes":0,"standing":"owing","owedBytes":1}]},
                          {"id":5,"name":"Nitrate","downloads":[]},{"id":6,"name":"Harbour"}]}
        """#)
        #expect(everything.countsDownloads)
        #expect(everything.measures == [.downloads, .ratio, .bonusPoints])
        // A private indexer with downloads is a line of its own; the others stay under the lines.
        #expect(everything.entries.map(\.id) == ["tracker-c411", "indexer-4"])
        #expect(everything.othersWithoutDownloads.map(\.name) == ["Nitrate", "Harbour"])
        #expect(everything.entry("indexer-4")?.name == "Projector")
        // A page open on an indexer whose downloads left the period still shows it, without a download.
        #expect(everything.entry("indexer-5")?.name == "Nitrate")
        #expect(everything.entry("indexer-5")?.downloads?.isEmpty == true)
        #expect(everything.entry("indexer-6")?.name == "Harbour")
        #expect(everything.entry("indexer-9") == nil)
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

    @Test func theTilesHistogramStacksEachDaysDownloads() throws {
        let now = Date(timeIntervalSince1970: (10 * day + 12 * 3_600_000) / 1000)
        let downloads = try [
            download("today", at: 10 * day + 3_600_000, standing: "paidBack", ratio: 1.5),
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

    @Test func theTilesHistogramKeepsABusyDaysBlocksWithinItsHeight() {
        let height: CGFloat = 22
        let stacked = { (tallest: Int) -> CGFloat in
            let blocks = DownloadsHistogram.blocks(tallest: tallest, in: height)
            return CGFloat(tallest) * blocks.height + CGFloat(tallest - 1) * blocks.gap
        }
        // A quiet day keeps its blocks apart.
        #expect(DownloadsHistogram.blocks(tallest: 2, in: height).gap == 2)
        #expect(DownloadsHistogram.blocks(tallest: 2, in: height).height == 10)
        // A season grabbed in a day: every block still drawn, none past the top.
        #expect((2...60).allSatisfy { DownloadsHistogram.blocks(tallest: $0, in: height).height > 0 })
        #expect((2...60).allSatisfy { stacked($0) <= height + 0.001 })
    }

    @Test func theTileShowsDownloadsOnlyWithALineToShow() throws {
        let followed = try trackers(#"{"period":"30d","trackers":[{"tracker":"c411","name":"C411","readings":[],"downloads":[]}]}"#)
        #expect(followed.tileShowsDownloads(.downloads))
        #expect(!followed.tileShowsDownloads(.ratio))
        // No tracker followed, no indexer gave a download: its rows, not a header with nothing under it.
        let none = try trackers(#"{"period":"30d","trackers":[],"otherIndexers":[{"id":4,"name":"Projector","downloads":[]}]}"#)
        #expect(none.countsDownloads)
        #expect(!none.tileShowsDownloads(.downloads))
        // No download client counted them.
        let ratioOnly = try trackers(#"{"period":"30d","trackers":[{"tracker":"c411","name":"C411","readings":[{"at":0,"ratio":2}]}]}"#)
        #expect(!ratioOnly.tileShowsDownloads(.downloads))
    }

    @Test func theTileShowsTheTrackersKeptByOneNameInItsTwoViews() throws {
        let answer = try trackers(#"""
        {"period":"30d","trackers":[{"tracker":"a","name":"Aurora","readings":[],"downloads":[]},{"tracker":"b","name":"Beam","readings":[],"downloads":[]}],
        "otherIndexers":[{"id":4,"name":"Projector","downloads":[]}]}
        """#)
        #expect(answer.tileChoices(.ratio).map(\.id) == ["tracker-a", "tracker-b", "indexer-4"])
        // An indexer that gave nothing has no line among the downloads.
        #expect(answer.tileChoices(.downloads).map(\.name) == ["Aurora", "Beam"])
        #expect(answer.onTile(.ratio, without: ["tracker-a"]).rows.map(\.name) == ["Beam", "Projector"])
        #expect(answer.onTile(.downloads, without: ["tracker-a"]).entries.map(\.name) == ["Beam"])
        #expect(answer.onTile(.ratio, without: []) == answer)
        #expect(answer.onTile(.downloads, without: ["tracker-a", "tracker-b"]).entries.count == 2)
    }

    @Test func thePeriodSaysTheLastDays() {
        #expect(StoragePeriod.week.lastTitle == "Last 7 days")
        #expect(StoragePeriod.month.lastTitle == "Last 30 days")
    }
}
