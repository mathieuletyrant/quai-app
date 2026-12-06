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
        #expect(up.color == Palette.accent)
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
        #expect(
            byQuai.disabledNote(locale: english, timeZone: .gmt)
                == "Disabled in Prowlarr by Quai on Dec 1: Radarr and Sonarr don't download from it."
        )
        let byHand = try tracker(ratios: [], extra: #""disabled":true,"#)
        #expect(byHand.disabledNote(locale: english, timeZone: .gmt) == "Disabled in Prowlarr: Radarr and Sonarr don't download from it.")
        #expect(try tracker(ratios: []).disabledNote() == nil)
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

    @Test func notReadSaysTheLastRatioWhenThereIsOneThenWhatToDo() throws {
        let before = try tracker(ratios: [], extra: #""ratio":1.87,"readAt":0,"notRead":{"reason":"Key refused","since":1},"#)
        #expect(before.notReadAdvice.hasPrefix("Last read "))
        #expect(before.notReadAdvice.hasSuffix("(\(Format.ratio(1.87))). Set a new key in Quai Home's console, Trackers."))
        let never = try tracker(ratios: [], extra: #""notRead":{"reason":"Key refused","since":1},"#)
        #expect(never.notReadAdvice == "Set a new key in Quai Home's console, Trackers.")
    }

    @Test func theUploadAndDownloadWhatTheTrackerGives() throws {
        let both = try tracker(ratios: [], extra: #""uploadedBytes":4.82e12,"downloadedBytes":2e12,"#)
        #expect(both.transfer == "↑ \(Format.bytes(4.82e12)) uploaded  ↓ \(Format.bytes(2e12)) downloaded")
        #expect(try tracker(ratios: [], extra: #""uploadedBytes":1e9,"#).transfer == "↑ \(Format.bytes(1e9)) uploaded")
        #expect(try tracker(ratios: []).transfer == nil)
    }

    @Test func theBonusPointsTheirGainOverThePeriodPerHourAndSeedsWhatTheTrackerGives() throws {
        let readings = #"[{"at":0,"ratio":2,"bonusPoints":1440},{"at":3600000,"ratio":2},{"at":7200000,"ratio":2.1,"bonusPoints":18240.4}]"#
        let all = try tracker(
            #"{"tracker":"v3x","name":"V3X","bonusPoints":18240.4,"bonusPointsPerHour":58,"seeding":64,"readings":\#(readings)}"#
        )
        #expect(all.seedNote(over: .month, locale: english) == "18,240 bonus points · +16,800 this month · 58 an hour · seeding 64")
        // One reading with them: no gain to say.
        let once = try tracker(ratios: [2], extra: #""bonusPoints":4315.38,"seeding":13,"#)
        #expect(once.seedNote(over: .week, locale: english) == "4,315 bonus points · seeding 13")
        // Points spent: no gain said.
        let spent = try tracker(#"{"tracker":"c411","name":"C411","bonusPoints":47,"readings":[{"at":0,"ratio":2,"bonusPoints":300},{"at":1,"ratio":2,"bonusPoints":47}]}"#)
        #expect(spent.seedNote(over: .month, locale: english) == "47 bonus points")
        #expect(try tracker(ratios: [2, 3]).seedNote(over: .month) == nil)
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
