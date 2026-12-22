import Foundation
import Testing
@testable import Quai

struct FormatDayTests {
    private let british = Locale(identifier: "en_GB")

    @Test func showsTheDayTheServerSent() {
        #expect(Format.day("2026-11-17", locale: british) == "17 Nov 2026")
        // The first day of a year stays in it, whatever the iPhone's time zone.
        #expect(Format.day("2027-01-01", locale: british) == "1 Jan 2027")
    }

    @Test func isNilWhenItIsNotADay() {
        #expect(Format.day("", locale: british) == nil)
        #expect(Format.day("soon", locale: british) == nil)
        #expect(Format.day("2026-13-01", locale: british) == nil)
        #expect(Format.day("2026-02-31", locale: british) == nil)
        #expect(Format.day("2026-11-17-extra", locale: british) == nil)
    }
}

struct FormatCountTests {
    private let american = Locale(identifier: "en_US")

    @Test func aCountIsWholeAndGrouped() {
        #expect(Format.count(18_240, locale: american) == "18,240")
        #expect(Format.count(4315.38, locale: american) == "4,315")
        #expect(Format.count(0, locale: american) == "0")
    }

    @Test func aCountPastWhatAnIntHoldsOrBelowZeroDoesNotTrap() {
        #expect(Format.count(1e21, locale: american).hasPrefix("4,611,686,018"))
        #expect(Format.count(-5, locale: american) == "0")
    }
}

struct FormatBytesTests {
    @Test func nothingIsAZeroNotAWord() {
        // Not "Zero kB".
        #expect(Format.bytes(0).hasPrefix("0"))
    }
}

struct FormatDurationTests {
    private let day = 86_400.0

    @Test func aYearIsNeverSaidAsTwelveMonths() {
        #expect(Format.duration(359 * day) == "11 months")
        #expect(Format.duration(360 * day) == "11 months")
        #expect(Format.duration(364 * day, short: true) == "11 mo")
        #expect(Format.duration(725 * day) == "1 year 11 months")
        #expect(Format.duration(729 * day, short: true) == "1 y 11 mo")
        #expect(Format.duration(730 * day) == "2 years")
    }
}

struct FormatPercentTests {
    @Test func whatIsNotDoneNeverSaysAllOfIt() {
        #expect(Format.percent(0.999) == Format.percent(0.99))
        #expect(Format.percent(0.9951) == Format.percent(0.99))
        #expect(Format.percent(1) != Format.percent(0.999))
        // Below that, to the nearest.
        #expect(Format.percent(0.566) == Format.percent(0.57))
    }
}
