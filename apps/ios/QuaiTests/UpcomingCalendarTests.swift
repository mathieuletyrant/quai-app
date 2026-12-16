import Foundation
import Testing
@testable import Quai

struct UpcomingCalendarTests {
    /// Wednesday Nov 25, 2026, 11:00 in Paris.
    private let schedule = UpcomingSchedule(now: Date(timeIntervalSince1970: 1_795_600_800), timeZone: "Europe/Paris")

    private func item(_ json: String) throws -> UpcomingItem {
        try JSONDecoder().decode(UpcomingItem.self, from: Data(json.utf8))
    }

    /// A planned deletion at that moment, named by it.
    private func deletion(_ seconds: Int, frees: Int? = nil) throws -> UpcomingItem {
        let freed = frees.map { #","freesBytes":\#($0)"# } ?? ""
        return try item(#"{"id":"d\#(seconds)","kind":"plannedDeletion","service":"reclaimerr","title":"T","at":\#(seconds),"timed":false,"earliest":false\#(freed)}"#)
    }

    /// An episode airing at that moment.
    private func episode(_ seconds: Int) throws -> UpcomingItem {
        try item(#"{"id":"e\#(seconds)","kind":"releaseDay","service":"sonarr","title":"Severance","episode":"S02E05","at":\#(seconds),"timed":true,"earliest":false}"#)
    }

    @Test func aWeekRunsMondayToSundayWithEachThingOnItsDay() throws {
        // Today 21:00, Thu Nov 26 at 21:00 and at 10:00.
        let weeks = try schedule.weeks([episode(1_795_636_800), deletion(1_795_683_600), episode(1_795_723_200)])
        #expect(weeks.map(\.title) == ["This week"])
        let days = try #require(weeks.first).days
        #expect(days.map(\.weekday) == ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"])
        #expect(days.map(\.number) == [23, 24, 25, 26, 27, 28, 29])
        #expect(days.map(\.isPast) == [true, true, false, false, false, false, false])
        #expect(days.map(\.isToday) == [false, false, true, false, false, false, false])
        #expect(days[2].items.map(\.id) == ["e1795636800"])
        // In the order given: the list's, by date.
        #expect(days[3].items.map(\.id) == ["d1795683600", "e1795723200"])
        #expect(days[4].items.isEmpty)
    }

    @MainActor @Test func eachOfTodaysDotsHasItsRowOnTheTile() throws {
        // Three things today, one tomorrow: the strip draws three dots, the tile lists those three.
        let items = try [deletion(1_795_640_400), episode(1_795_723_200), deletion(1_795_608_000), episode(1_795_636_800)]
        let week = try #require(schedule.weeks(items).first)
        let dots = week.days[2].items.prefix(UpcomingWeekStrip.dotsPerDay)
        #expect(dots.count == 3)
        #expect(Set(dots.map(\.id)) == Set(schedule.soonest(items, count: UpcomingTile.rows).map(\.id)))
    }

    @Test func onlyThisWeekAndTheWeeksWithSomethingAreKept() throws {
        // Mon Nov 30 (next week), Wed Dec 16 (three weeks on): the week of Dec 7 has nothing.
        let weeks = try schedule.weeks([deletion(1_796_032_800), deletion(1_797_415_200)])
        #expect(weeks.map(\.title) == ["This week", "Next week", "Dec 14–20"])
        #expect(weeks[0].items.isEmpty)
        #expect(weeks[0].summary == "Nothing planned")
        #expect(weeks[1].days[0].items.count == 1)
        #expect(weeks[2].days[2].items.count == 1)
    }

    @Test func nothingPlannedStillShowsThisWeek() {
        let weeks = schedule.weeks([])
        #expect(weeks.map(\.title) == ["This week"])
        #expect(weeks[0].days.count == 7)
        #expect(weeks[0].freedText == nil)
        #expect(!weeks[0].goesAllWeek)
    }

    @Test func aWeekOfSeedCleanupsTakesTheWholeWeekNotADay() throws {
        // Mon Nov 30 to Sun Dec 6.
        let cleanups = try item(#"{"id":"s","kind":"seedCleanup","service":"cleanuparr","title":"2 torrents","at":1796032800,"until":1796547600,"timed":false,"earliest":false,"count":2}"#)
        let weeks = schedule.weeks([cleanups])
        #expect(weeks.map(\.title) == ["This week", "Next week"])
        #expect(weeks[0].allWeek.isEmpty)
        #expect(weeks[1].allWeek.map(\.id) == ["s"])
        #expect(weeks[1].days.allSatisfy { $0.items.isEmpty })
        #expect(weeks[1].goesAllWeek)
        #expect(weeks[1].summary == "1 going")
        // Said with its days, as in the list.
        #expect(schedule.whenOnItsDay(cleanups) == "Mon Nov 30 – Sun Dec 6")
    }

    @Test func aRangeStartedBeforeTodayStaysInItsWeek() throws {
        // Mon Nov 23 to Sun Nov 29: started two days ago.
        let cleanups = try item(#"{"id":"s","kind":"seedCleanup","service":"cleanuparr","title":"3 torrents","at":1795428000,"until":1795942800,"timed":false,"earliest":false,"count":3}"#)
        let weeks = schedule.weeks([cleanups])
        #expect(weeks.count == 1)
        #expect(weeks[0].allWeek.map(\.id) == ["s"])
    }

    @Test func whatIsAlreadyPastShowsToday() throws {
        // Tue Nov 24, 07:00: a deletion Reclaimerr hasn't made yet.
        let weeks = try schedule.weeks([deletion(1_795_500_000)])
        #expect(weeks[0].days[1].items.isEmpty)
        #expect(weeks[0].days[2].items.count == 1)
    }

    @Test func aCleanupByRatioIsInNoWeek() throws {
        let byRatio = try item(#"{"id":"r","kind":"seedCleanup","service":"cleanuparr","title":"1 torrent","timed":false,"earliest":false,"count":1}"#)
        let weeks = schedule.weeks([byRatio])
        #expect(weeks.count == 1)
        #expect(weeks[0].items.isEmpty)
    }

    @Test func aWeekAddsUpWhatComesWhatGoesAndTheSpaceBack() throws {
        let weeks = try schedule.weeks([episode(1_795_636_800), deletion(1_795_683_600, frees: 1000), deletion(1_795_723_200, frees: 500)])
        #expect(weeks[0].summary == "1 coming · 2 going")
        #expect(weeks[0].freesBytes == 1500)
        #expect(weeks[0].freedText != nil)
        // One side alone, as under a filter.
        #expect(try schedule.weeks([episode(1_795_636_800)])[0].summary == "1 coming")
    }

    @Test func theWeekAcrossTheNewYearKeepsItsSevenDays() throws {
        // From Wed Dec 30, 2026: Sat Jan 2 is this week, Mon Jan 4 the next.
        let newYear = UpcomingSchedule(now: Date(timeIntervalSince1970: 1_798_621_200), timeZone: "Europe/Paris")
        let weeks = try newYear.weeks([deletion(1_798_880_400), deletion(1_799_053_200)])
        #expect(weeks.map(\.title) == ["This week", "Next week"])
        #expect(weeks[0].days.map(\.number) == [28, 29, 30, 31, 1, 2, 3])
        #expect(weeks[0].days[5].items.count == 1)
        #expect(weeks[1].days[0].items.count == 1)
    }

    @Test func onAWeekAThingHasItsServicesColourAndGoesAsAnOutline() throws {
        let coming = try episode(1_795_636_800)
        let going = try deletion(1_795_683_600)
        // The colour of its row's dot, so a day's dots and its rows read as the same things.
        #expect(coming.serviceColor == ServiceLook.color("sonarr"))
        #expect(going.serviceColor == ServiceLook.color("reclaimerr"))
        #expect(coming.serviceColor != going.serviceColor)
        // Filled when it comes, an outline when it goes.
        #expect(coming.isComing)
        #expect(!going.isComing)
    }

    @Test func underItsDayARowSaysItsTimeWhenItHasOne() throws {
        // Thu Nov 26, 21:00.
        #expect(try schedule.whenOnItsDay(episode(1_795_723_200)) == "21:00")
        let removal = try item(#"{"id":"x","kind":"stuckRemoval","service":"cleanuparr","title":"Lost","at":1795699800,"timed":true,"earliest":true,"fixId":"removal-1"}"#)
        #expect(schedule.whenOnItsDay(removal) == "earliest 14:30")
        // Without a time, as the list says it.
        #expect(try schedule.whenOnItsDay(deletion(1_796_032_800)) == "Mon Nov 30")
        let movie = try item(#"{"id":"m","kind":"releaseDay","service":"radarr","title":"Dune","at":1795561200,"timed":false,"earliest":false}"#)
        #expect(schedule.whenOnItsDay(movie) == "out today")
    }

    @Test func theViewIsKeptByItsName() {
        #expect(UpcomingShownAs(rawValue: "calendar") == .calendar)
        #expect(UpcomingShownAs(rawValue: "list") == .list)
        #expect(UpcomingShownAs.storageKey != UpcomingShownAs.tileStorageKey)
    }
}
