import Foundation
import Testing
@testable import Quai

struct TrackersTests {
    private let english = Locale(identifier: "en_US")

    private func tracker(_ json: String) throws -> TrackerRatio {
        try JSONDecoder().decode(TrackerRatio.self, from: Data(json.utf8))
    }

    /// A tracker read at these ratios, an hour apart.
    private func tracker(ratios: [Double], extra: String = "") throws -> TrackerRatio {
        let readings = ratios.enumerated().map { #"{"at":\#(Double($0.offset) * 3_600_000),"ratio":\#($0.element)}"# }
        return try tracker(#"{"tracker":"c411","name":"C411",\#(extra)"readings":[\#(readings.joined(separator: ","))]}"#)
    }

    @Test func theRatioHasTwoDecimals() {
        #expect(Format.ratio(2.41, locale: english) == "2.41")
        #expect(Format.ratio(2, locale: english) == "2.00")
        #expect(Format.ratio(1.876, locale: english) == "1.88")
    }

    @Test func theChangeOverThePeriodUpDownOrNone() throws {
        let up = try tracker(ratios: [2.23, 2.3, 2.41]).change(over: .month, locale: english)
        #expect(up == RatioChange(amount: "+0.18", span: "this month", isUp: true))
        #expect(up?.text == "+0.18 this month")
        let down = try tracker(ratios: [1.17, 1.12]).change(over: .week, locale: english)
        #expect(down?.text == "−0.05 this week")
        #expect(down?.isUp == false)
        // Too small to show in hundredths: no change.
        let flat = try tracker(ratios: [1.5, 1.501]).change(over: .year, locale: english)
        #expect(flat?.text == "No change this year")
        #expect(flat?.amount.isEmpty == true)
        #expect(try tracker(ratios: [1, 2]).change(over: .all, locale: english)?.text == "+1.00 since the first reading")
        // Under two readings, nothing to compare.
        #expect(try tracker(ratios: [2.41]).change(over: .month) == nil)
        #expect(try tracker(ratios: []).change(over: .month) == nil)
    }

    /// The small tile's arrow: how the ratio moved over the tile's week.
    @Test func theSmallTilesArrowSaysHowTheRatioMovedThisWeek() throws {
        let up = try #require(try TrackersTile.trend(tracker(ratios: [2.23, 2.41])))
        #expect(up.systemImage == "arrow.up")
        #expect(up.color == Palette.ok)
        let down = try #require(try TrackersTile.trend(tracker(ratios: [1.17, 1.12])))
        #expect(down.systemImage == "arrow.down")
        // No arrow when it didn't move, under two readings, or not read.
        #expect(try TrackersTile.trend(tracker(ratios: [1.5, 1.501]))?.systemImage == nil)
        #expect(try TrackersTile.trend(tracker(ratios: [2.41]))?.systemImage == nil)
        let stale = #""notRead":{"reason":"Key refused (HTTP 403)","since":0},"#
        #expect(try TrackersTile.trend(tracker(ratios: [1, 2], extra: stale))?.systemImage == nil)
    }

    @Test func freeleechShowsWhileItsReadingStands() throws {
        #expect(try tracker(ratios: [2], extra: #""ratio":2,"freeleech":true,"#).isFreeleech)
        #expect(try !tracker(ratios: [2], extra: #""ratio":2,"freeleech":false,"#).isFreeleech)
        #expect(try !tracker(ratios: [2], extra: #""ratio":2,"#).isFreeleech)
        // Not read since: the freeleech it said may be over.
        let stale = #""ratio":2,"freeleech":true,"notRead":{"reason":"Key refused (HTTP 403)","since":0},"#
        #expect(try !tracker(ratios: [2], extra: stale).isFreeleech)
    }

    /// Under the tile's ratio: "Not read" first, else the week's change, nothing when it didn't move.
    @Test func theTileSaysItsPeriodOnce() {
        // The tile's curves and changes are over the week, said once in its header; the Trackers screen goes further.
        #expect(TrackersTile.period == .week)
        #expect(TrackersTile.periodLabel == "7 days")
    }

    @Test func theTileNoteSaysNotReadOrTheWeeksChange() throws {
        #expect(try tracker(ratios: [2.37, 2.41]).tileNote(locale: english)?.text == "+0.04")
        #expect(try tracker(ratios: [1.13, 1.12]).tileNote(locale: english)?.text == "−0.01")
        #expect(try tracker(ratios: [1.5, 1.501]).tileNote(locale: english) == nil)
        #expect(try tracker(ratios: [2]).tileNote(locale: english) == nil)
        let stale = #""ratio":2,"notRead":{"reason":"Key refused (HTTP 403)","since":0},"#
        #expect(try tracker(ratios: [1, 2], extra: stale).tileNote(locale: english)?.text == "Not read")
    }

    /// A disabled tracker stays on the tile, said disabled under its ratio; Not read keeps priority.
    @Test func theTileNoteSaysDisabledUnlessNotRead() throws {
        let disabled = try tracker(ratios: [0.8, 0.9], extra: #""disabled":true,"#)
        #expect(disabled.isDisabled)
        #expect(disabled.tileNote(locale: english)?.text == "Disabled")
        let both = #""disabled":true,"notRead":{"reason":"Key refused (HTTP 403)","since":0},"#
        #expect(try tracker(ratios: [1, 2], extra: both).tileNote(locale: english)?.text == "Not read")
        #expect(try !tracker(ratios: [1], extra: #""disabled":false,"#).isDisabled)
    }

    @Test func aDisabledTrackerSaysWhenQuaiDisabledItOrNot() throws {
        // 2026-12-01 10:00 UTC.
        let byQuai = try tracker(ratios: [], extra: #""disabled":true,"disabledAt":1796119200000,"#)
        #expect(byQuai.disabledLine == "Disabled by Quai")
        #expect(byQuai.disabledSinceLine(locale: english, timeZone: .gmt) == "Since Dec 1")
        let byHand = try tracker(ratios: [], extra: #""disabled":true,"#)
        #expect(byHand.disabledLine == "Disabled in Prowlarr")
        #expect(byHand.disabledSinceLine() == nil)
    }

    /// The threshold is among the chart's values: its dashed line stays inside the chart.
    @Test func theChartMakesRoomForTheThreshold() {
        let scale = ChartScale(ratios: [2.2, 2.4] + [1.0])
        #expect(scale.curveFloor < 1)
        #expect(scale.ceiling > 2.4)
    }

    @Test func theTileSaysTheRatioNotReadOrNotYet() throws {
        #expect(try tracker(ratios: [2.41], extra: #""ratio":2.41,"#).tileRatio == Format.ratio(2.41))
        // Not read, but a ratio from before: the ratio.
        #expect(try tracker(ratios: [], extra: #""ratio":1.87,"notRead":{"reason":"Key refused","since":0},"#).tileRatio == Format.ratio(1.87))
        #expect(try tracker(ratios: [], extra: #""notRead":{"reason":"Key refused","since":0},"#).tileRatio == "Not read")
        #expect(try tracker(ratios: []).tileRatio == "Not yet")
    }

    @Test func aNewKeyIsSetOnTheConsolesTrackersPage() throws {
        let console = try #require(URL(string: "http://umbrel.local:3078"))
        #expect(console.consolePage("trackers").absoluteString == "http://umbrel.local:3078#trackers")
        let outside = try #require(URL(string: "https://quai.example.com/console/"))
        #expect(outside.consolePage("trackers").absoluteString == "https://quai.example.com/console/#trackers")
    }

    /// Only a key refused is settled by a new one; another failure is said as it is.
    @Test func notReadSaysWhyInAFewWordsAndWhenItWasLastRead() throws {
        let refused = try tracker(ratios: [], extra: #""ratio":1.87,"readAt":0,"notRead":{"reason":"Key refused (HTTP 403)","since":1},"#)
        #expect(refused.isKeyRefused)
        #expect(refused.notReadLine == "Key refused")
        #expect(refused.lastReadLine?.hasPrefix("Last read ") == true)
        let unreachable = try tracker(ratios: [], extra: #""notRead":{"reason":"Unreachable: timed out","since":1},"#)
        #expect(!unreachable.isKeyRefused)
        #expect(unreachable.notReadLine == "Unreachable: timed out")
        #expect(unreachable.lastReadLine == nil)
        #expect(try tracker(ratios: [2]).notReadLine == nil)
    }

    @Test func theUploadAndDownloadWhatTheTrackerGives() throws {
        let both = try tracker(ratios: [], extra: #""uploadedBytes":4.82e12,"downloadedBytes":2e12,"#)
        #expect(both.transfer == "↑ \(Format.bytes(4.82e12)) uploaded  ↓ \(Format.bytes(2e12)) downloaded")
        #expect(try tracker(ratios: [], extra: #""uploadedBytes":1e9,"#).transfer == "↑ \(Format.bytes(1e9)) uploaded")
        #expect(try tracker(ratios: []).transfer == nil)
    }

    /// A tracker at these bonus points, an hour apart, at a ratio of 2.
    private func tracker(bonusPoints: [Double?], extra: String = "") throws -> TrackerRatio {
        let readings = bonusPoints.enumerated().map { reading in
            let points = reading.element.map { #","bonusPoints":\#($0)"# } ?? ""
            return #"{"at":\#(Double(reading.offset) * 3_600_000),"ratio":2\#(points)}"#
        }
        let last = bonusPoints.last.flatMap(\.self).map { #""bonusPoints":\#($0),"# } ?? ""
        return try tracker(#"{"tracker":"c411","name":"C411",\#(last)\#(extra)"readings":[\#(readings.joined(separator: ","))]}"#)
    }

    /// Earned is the sum of the rises, spent the sum of the drops: a spend doesn't hide what was earned.
    @Test func theBonusPointsEarnedAndSpentOverThePeriod() throws {
        let spender = try tracker(bonusPoints: [6440, 16_000, 11_000, 18_240.4], extra: #""bonusPointsPerHour":58,"seeding":64,"#)
        #expect(spender.hasBonusPoints)
        #expect(spender.bonusPointsEarned.rounded() == 16_800)
        #expect(spender.bonusPointsSpent == 5000)
        #expect(spender.bonusPointsChange(over: .month, locale: english) == "+16,800 this month")
        #expect(spender.seedNote(over: .month, locale: english) == "−5,000 spent this month · 58 an hour · seeding 64")
        // The spend is marked where the curve dropped.
        #expect(spender.bonusPointsSpends == [ChartPoint(date: Date(timeIntervalSince1970: 7200), value: 11_000)])
        // A reading without them (before Quai kept them) is skipped, not read as 0.
        let gap = try tracker(bonusPoints: [1440, nil, 18_240])
        #expect(gap.bonusPointsCurve.map(\.value) == [1440, 18_240])
        #expect(gap.bonusPointsSpends.isEmpty)
        #expect(gap.bonusPointsChange(over: .week, locale: english) == "+16,800 this week")
        #expect(gap.seedNote(over: .week, locale: english) == nil)
    }

    @Test func theBonusPointsEdgesOneReadingOnlySpentNoneAtAll() throws {
        // One reading with them: their figure, no change to say.
        let once = try tracker(bonusPoints: [4315.38], extra: #""seeding":13,"#)
        #expect(once.hasBonusPoints)
        #expect(once.bonusPointsChange(over: .week) == nil)
        #expect(once.seedNote(over: .week, locale: english) == "seeding 13")
        #expect(once.bonusPointsSpends.isEmpty)
        // Only spent: nothing earned, the spend said under the chart.
        let spent = try tracker(bonusPoints: [300, 47])
        #expect(spent.bonusPointsChange(over: .month, locale: english) == "Nothing earned this month")
        #expect(spent.seedNote(over: .month, locale: english) == "−253 spent this month")
        // Under a point is a tracker's rounding, not a spend: neither said nor marked, even summed to one.
        let rounding = try tracker(bonusPoints: [18_240.4, 18_240, 18_240.6, 18_240])
        #expect(rounding.bonusPointsSpends.isEmpty)
        #expect(rounding.bonusPointsSpent == 0)
        #expect(rounding.seedNote(over: .month) == nil)
        // No bonus points: no tabs, its seeds alone.
        let none = try tracker(ratios: [2, 3], extra: #""seeding":9,"#)
        #expect(!none.hasBonusPoints)
        #expect(none.bonusPointsCurve.isEmpty)
        #expect(none.bonusPointsChange(over: .month) == nil)
        #expect(none.seedNote(over: .month, locale: english) == "seeding 9")
        #expect(try tracker(ratios: [2, 3]).seedNote(over: .month) == nil)
    }

    /// The bonus points' chart: whole values, never under 0, room around the curve.
    @Test func theBonusPointsChartCountsInWholeValues() {
        let scale = ChartScale(counts: [6440, 18_240])
        #expect(scale.curveFloor < 6440)
        #expect(scale.ceiling > 18_240)
        #expect(scale.floor == scale.curveFloor)
        #expect(scale.unit.isEmpty)
        #expect(scale.label(18_000) == 18_000.formatted(.number.precision(.fractionLength(0))))
        #expect(!scale.ticks.isEmpty)
        #expect(ChartScale(counts: [1, 2]).curveFloor == 0)
        let flat = ChartScale(counts: [500, 500])
        #expect(flat.ceiling > flat.curveFloor)
    }

    /// The ratio is drawn by the disks' chart: its scale, without the marks' lane, never under 0.
    @Test func theChartHasRoomAroundTheCurveNeverBelowZero() throws {
        let scale = try ChartScale(ratios: tracker(ratios: [2.2, 2.4]).points.map(\.value))
        #expect(scale.curveFloor < 2.2)
        #expect(scale.ceiling > 2.4)
        #expect(scale.floor == scale.curveFloor)
        #expect(scale.unit.isEmpty)
        #expect(scale.label(2.25) == 2.25.formatted(.number.precision(.fractionLength(0...2))))
        #expect(!scale.ticks.isEmpty)
        let flat = ChartScale(ratios: [1, 1])
        #expect(flat.ceiling > flat.curveFloor)
        #expect(ChartScale(ratios: [0.01, 0.02]).curveFloor == 0)
        #expect(try tracker(ratios: [1.5, 2]).points.point(near: Date(timeIntervalSince1970: 3000))?.value == 2)
    }

    @Test func theLastReadingOfAnyTrackerAtATimeTodayOnADayBefore() throws {
        let trackers = try [
            tracker(ratios: [], extra: #""readAt":7200000,"#),
            tracker(ratios: [], extra: #""readAt":3600000,"#),
            tracker(ratios: []),
        ]
        #expect(trackers.lastRead == Date(timeIntervalSince1970: 7200))
        #expect([TrackerRatio]().lastRead == nil)
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        // Noon UTC: a minute before is the same day, three days before is not.
        let now = Date(timeIntervalSince1970: 1_800_014_400)
        #expect(now.addingTimeInterval(-60).readingTime(now: now, calendar: utc).hasPrefix("at "))
        #expect(now.addingTimeInterval(-3 * 24 * 3600).readingTime(now: now, calendar: utc).hasPrefix("on "))
    }
}
