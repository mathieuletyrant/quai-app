import Foundation
import Testing
@testable import Quai

struct UpcomingScheduleTests {
    /// Wednesday Nov 25, 2026, 11:00 in Paris.
    private let schedule = UpcomingSchedule(now: Date(timeIntervalSince1970: 1_795_600_800), timeZone: "Europe/Paris")

    private func item(_ json: String) throws -> UpcomingItem {
        try JSONDecoder().decode(UpcomingItem.self, from: Data(json.utf8))
    }

    @Test func todaySaysTheTimeOnly() throws {
        let episode = try item(#"{"id":"r1","kind":"releaseDay","service":"sonarr","title":"Severance","episode":"S02E05","at":1795636800,"timed":true,"earliest":false}"#)
        #expect(schedule.when(episode) == "21:00")
        #expect(schedule.period(episode) == .today)
        let movie = try item(#"{"id":"r2","kind":"releaseDay","service":"radarr","title":"Dune","at":1795561200,"timed":false,"earliest":false}"#)
        #expect(schedule.when(movie) == "out today")
        let removal = try item(#"{"id":"x","kind":"stuckRemoval","service":"cleanuparr","title":"Lost","at":1795613400,"timed":true,"earliest":true,"fixId":"removal-1"}"#)
        #expect(schedule.when(removal) == "earliest 14:30")
    }

    @Test func otherDaysSayTheDayAndARangeFitsOnOneLine() throws {
        let deletion = try item(#"{"id":"d","kind":"plannedDeletion","service":"reclaimerr","title":"Runner","at":1796032800,"timed":false,"earliest":false,"fixId":"deletion-9"}"#)
        #expect(schedule.when(deletion) == "Mon Nov 30")
        let week = try item(#"{"id":"s","kind":"seedCleanup","service":"cleanuparr","title":"5 torrents","at":1795683600,"until":1795942800,"timed":false,"earliest":false,"count":5}"#)
        #expect(schedule.when(week) == "Thu–Sun, Nov 26–29")
        let acrossMonths = try item(#"{"id":"s2","kind":"seedCleanup","service":"cleanuparr","title":"2 torrents","at":1796032800,"until":1796547600,"timed":false,"earliest":false,"count":2}"#)
        #expect(schedule.when(acrossMonths) == "Mon Nov 30 – Sun Dec 6")
        // A week starting today still says its days.
        let thisWeek = try item(#"{"id":"s4","kind":"seedCleanup","service":"cleanuparr","title":"3 torrents","at":1795613400,"until":1795942800,"timed":false,"earliest":false,"count":3}"#)
        #expect(schedule.when(thisWeek) == "Wed–Sun, Nov 25–29")
        let byRatio = try item(#"{"id":"s3","kind":"seedCleanup","service":"cleanuparr","title":"1 torrent","timed":false,"earliest":false,"count":1}"#)
        #expect(schedule.period(byRatio) == .byRatio)
    }

    @Test func periodsCountDaysFromTodayThenGoByMonth() throws {
        let at = { (seconds: Int) in try item(#"{"id":"\#(seconds)","kind":"plannedDeletion","service":"reclaimerr","title":"T","at":\#(seconds),"timed":false,"earliest":false}"#) }
        // Thu Nov 26 (this week), Wed Dec 16 (21 days ahead, but December).
        #expect(try schedule.period(at(1_795_683_600)) == .thisWeek)
        #expect(try schedule.period(at(1_797_415_200)) == .month(year: 2026, month: 12))
        // Fri Feb 12, 2027.
        #expect(try schedule.period(at(1_802_426_400)) == .month(year: 2027, month: 2))
        let groups = try schedule.periods([at(1_802_426_400), at(1_795_683_600), at(1_797_415_200)])
        #expect(groups.map(\.period) == [.thisWeek, .month(year: 2026, month: 12), .month(year: 2027, month: 2)])
        #expect(groups.map(\.title) == ["This week", "December", "February 2027"])
    }

    @Test func thisWeekEndsOnSunday() throws {
        let at = { (seconds: Int) in try item(#"{"id":"\#(seconds)","kind":"plannedDeletion","service":"reclaimerr","title":"T","at":\#(seconds),"timed":false,"earliest":false}"#) }
        // From Wed Nov 25: Sun Nov 29 at 20:00 is this week; Mon Nov 30, 5 days ahead, is not.
        #expect(try schedule.period(at(1_795_978_800)) == .thisWeek)
        #expect(try schedule.period(at(1_796_029_200)) == .thisMonth)
        // On a Sunday (Nov 29, 9:00), the next day already starts another week.
        let sunday = UpcomingSchedule(now: Date(timeIntervalSince1970: 1_795_939_200), timeZone: "Europe/Paris")
        #expect(try sunday.period(at(1_796_029_200)) == .thisMonth)
        // Across the new year (from Wed Dec 30, 2026): Sun Jan 3 is this week, Mon Jan 4 is January.
        let newYear = UpcomingSchedule(now: Date(timeIntervalSince1970: 1_798_621_200), timeZone: "Europe/Paris")
        #expect(try newYear.period(at(1_799_002_800)) == .thisWeek)
        #expect(try newYear.period(at(1_799_053_200)) == .month(year: 2027, month: 1))
    }

    @Test func thisMonthIsTheRestOfTheCalendarMonth() throws {
        // Wednesday Nov 4, 2026, 11:00 in Paris: Nov 20 is this month, Dec 2 already December.
        let early = UpcomingSchedule(now: Date(timeIntervalSince1970: 1_793_786_400), timeZone: "Europe/Paris")
        let nov20 = try item(#"{"id":"a","kind":"plannedDeletion","service":"reclaimerr","title":"T","at":1795168800,"timed":false,"earliest":false}"#)
        let dec2 = try item(#"{"id":"b","kind":"plannedDeletion","service":"reclaimerr","title":"T","at":1796205600,"timed":false,"earliest":false}"#)
        #expect(early.period(nov20) == .thisMonth)
        #expect(early.title(early.period(nov20)) == "This month")
        #expect(early.period(dec2) == .month(year: 2026, month: 12))
    }

    @Test func aRangeDropsItsWeekdaysOnlyWhenAsked() throws {
        // Thu Oct 28 – Sun Oct 31, 2027, and Thu Oct 28 – Wed Nov 3, 2027.
        let week = try item(#"{"id":"s","kind":"seedCleanup","service":"cleanuparr","title":"98 torrents","at":1824714000,"until":1824976800,"timed":false,"earliest":false,"count":98}"#)
        #expect(schedule.title(schedule.period(week)) == "October 2027")
        #expect(schedule.period(week).isMonth)
        #expect(schedule.when(week, weekdays: false) == "Oct 28–31")
        // The Home tile has no month's name above its rows: it keeps them.
        #expect(schedule.when(week) == "Thu–Sun, Oct 28–31")
        let acrossMonths = try item(#"{"id":"s2","kind":"seedCleanup","service":"cleanuparr","title":"3 torrents","at":1824714000,"until":1825236000,"timed":false,"earliest":false,"count":3}"#)
        #expect(schedule.when(acrossMonths, weekdays: false) == "Oct 28 – Nov 3")
        #expect(schedule.when(acrossMonths) == "Thu Oct 28 – Wed Nov 3")
    }

    @Test func saysWhatGoesThisWeek() throws {
        // Sat Nov 28: this week. Mon Nov 30 is next week: not counted.
        let deletion = try item(#"{"id":"d","kind":"plannedDeletion","service":"reclaimerr","title":"Runner","at":1795856400,"timed":false,"earliest":false}"#)
        let nextWeek = try item(#"{"id":"n","kind":"plannedDeletion","service":"reclaimerr","title":"Later","at":1796032800,"timed":false,"earliest":false}"#)
        let release = try item(#"{"id":"r","kind":"releaseDay","service":"radarr","title":"Dune","at":1795683600,"timed":false,"earliest":false}"#)
        #expect(schedule.goingThisWeek([deletion, nextWeek, release]) == "1 Reclaimerr deletion this week")
        // Maintainerr's alone are named after it; both services' aren't named after either.
        let collected = try item(#"{"id":"m","kind":"plannedDeletion","service":"maintainerr","title":"Up","at":1795856400,"timed":false,"earliest":true}"#)
        #expect(schedule.goingThisWeek([collected, collected]) == "2 Maintainerr deletions this week")
        #expect(schedule.goingThisWeek([deletion, collected]) == "2 deletions this week")
        let seed = try item(#"{"id":"s","kind":"seedCleanup","service":"cleanuparr","title":"5 torrents","at":1795683600,"timed":false,"earliest":false,"count":5}"#)
        #expect(schedule.goingThisWeek([deletion, seed]) == "2 going this week")
        #expect(schedule.goingThisWeek([release, nextWeek]) == nil)
    }

    @Test func countsWhatComesAndWhatGoesThisWeek() throws {
        // Sat Nov 28: this week. Mon Nov 30 is next week: not counted.
        let deletion = try item(#"{"id":"d","kind":"plannedDeletion","service":"reclaimerr","title":"Runner","at":1795856400,"timed":false,"earliest":false}"#)
        let nextWeek = try item(#"{"id":"n","kind":"plannedDeletion","service":"reclaimerr","title":"Later","at":1796032800,"timed":false,"earliest":false}"#)
        let release = try item(#"{"id":"r","kind":"releaseDay","service":"radarr","title":"Dune","at":1795683600,"timed":false,"earliest":false}"#)
        let seed = try item(#"{"id":"s","kind":"seedCleanup","service":"cleanuparr","title":"5 torrents","at":1795683600,"timed":false,"earliest":false,"count":5}"#)
        // A cleanup waiting on a ratio has no day: not this week.
        let byRatio = try item(#"{"id":"b","kind":"seedCleanup","service":"cleanuparr","title":"2 torrents","timed":false,"earliest":false,"count":2}"#)
        let week = schedule.thisWeek([deletion, nextWeek, release, seed, byRatio])
        #expect(week.coming == 1)
        #expect(week.going == 2)
        let quiet = schedule.thisWeek([])
        #expect(quiet.coming == 0)
        #expect(quiet.going == 0)
    }

    @Test func soonestTakesTheFirstByDateTodayIncludedAndSkipsUndated() throws {
        let today = try item(#"{"id":"t","kind":"releaseDay","service":"radarr","title":"Dune","at":1795561200,"timed":false,"earliest":false}"#)
        let laterRelease = try item(#"{"id":"r2","kind":"releaseDay","service":"sonarr","title":"Severance","episode":"S02E06","at":1796032800,"timed":false,"earliest":false}"#)
        let release = try item(#"{"id":"r1","kind":"releaseDay","service":"sonarr","title":"Percy Jackson","episode":"S03E03","at":1795683600,"timed":false,"earliest":false}"#)
        let byRatio = try item(#"{"id":"s","kind":"seedCleanup","service":"cleanuparr","title":"1 torrent","timed":false,"earliest":false,"count":1}"#)
        let deletion = try item(#"{"id":"d","kind":"plannedDeletion","service":"reclaimerr","title":"Runner","at":1796032900,"timed":false,"earliest":false}"#)
        let all = [deletion, laterRelease, byRatio, release, today]
        #expect(schedule.soonest(all, count: 3).map(\.id) == ["t", "r1", "r2"])
        #expect(schedule.soonest([deletion, release], count: 3).map(\.id) == ["r1", "d"])
        #expect(schedule.soonest([byRatio], count: 3).isEmpty)
        #expect(schedule.soonest([], count: 3).isEmpty)
    }

    @Test func saysTheFreedSpaceAfterTheDateOnlyWhenItComesBack() throws {
        let freeing = try item(#"{"id":"d","kind":"plannedDeletion","service":"reclaimerr","title":"Vampire Diaries S06","at":1796032800,"timed":false,"earliest":false,"freesBytes":24491050987}"#)
        #expect(freeing.freedText == "· +" + Format.bytes(24_491_050_987))
        let keeping = try item(#"{"id":"k","kind":"plannedDeletion","service":"reclaimerr","title":"Runner","at":1796032800,"timed":false,"earliest":false}"#)
        #expect(keeping.freedText == nil)
    }
}
