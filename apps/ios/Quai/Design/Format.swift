import SwiftUI

enum Format {
    /// A moment past: today its time ("14:32"), another day its date ("Nov 28").
    static func timeOrDay(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        calendar.isDate(date, inSameDayAs: now)
            ? date.formatted(date: .omitted, time: .shortened)
            : date.formatted(.dateTime.month(.abbreviated).day())
    }

    /// "12.4 MB/s"
    static func speed(_ bytesPerSecond: Double) -> String {
        let bytes = Int64(bytesPerSecond).formatted(.byteCount(style: .file, spellsOutZero: false))
        return String(localized: "\(bytes)/s")
    }

    /// "759 GB"
    static func bytes(_ bytes: Double) -> String {
        Int64(bytes).formatted(.byteCount(style: .file, spellsOutZero: false))
    }

    /// A count, whole and grouped: "18,240".
    static func count(_ count: Double, locale: Locale = .current) -> String {
        // A tracker says what it likes, and a number past Int's range traps the conversion (Double(Int.max)
        // rounds up past it, so the cap is lower).
        Int(min(max(count, 0), Double(Int.max / 2)).rounded()).formatted(.number.locale(locale))
    }

    /// "2.41": a tracker's ratio, always two decimals.
    static func ratio(_ ratio: Double, locale: Locale = .current) -> String {
        ratio.formatted(.number.precision(.fractionLength(2)).locale(locale))
    }

    /// "≈ 2 min", "≈ 1 hr 5 min"; under a minute: "< 1 min".
    static func remaining(_ seconds: Double) -> String {
        guard seconds >= 60 else { return String(localized: "< 1 min") }
        let rounded = Duration.seconds(Int64(seconds / 60) * 60)
        return "≈ " + rounded.formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
    }

    /// How long something has lasted (a seed time, a release's age), to the unit that matters: "5 hours", "41 days" (under two months), "7 months",
    /// "1 year 3 months"; `short` under a size: "5 h", "41 d", "7 mo", "1 y 3 mo".
    static func duration(_ seconds: Double, short: Bool = false) -> String {
        let hours = Int(min(max(seconds, 0), Double(Int.max / 2)) / 3600)
        let days = hours / 24
        // One whole text per unit and width: the catalog holds each one's plural ("1 hour", "5 hours").
        func monthsPart(_ count: Int) -> String {
            short ? String(localized: "\(count) mo") : String(localized: "\(count) months")
        }
        if hours < 1 { return short ? String(localized: "< 1 h") : String(localized: "less than an hour") }
        if days < 1 { return short ? String(localized: "\(hours) h") : String(localized: "\(hours) hours") }
        if days < 60 { return short ? String(localized: "\(days) d") : String(localized: "\(days) days") }
        // A year's last days are still its eleventh month: never "12 months".
        if days < 365 { return monthsPart(min(days / 30, 11)) }
        let count = days / 365, months = min(days % 365 / 30, 11)
        let years = short ? String(localized: "\(count) y") : String(localized: "\(count) years")
        return months == 0 ? years : years + " " + monthsPart(months)
    }

    /// A title's runtime: "1h 36m", "45m"; nil when unknown.
    static func runtime(_ minutes: Int?) -> String? {
        guard let minutes, minutes > 0 else { return nil }
        if minutes < 60 { return String(localized: "\(minutes)m") }
        let hours = minutes / 60, rest = String(format: "%02d", minutes % 60)
        return String(localized: "\(hours)h \(rest)m")
    }

    /// "42:07", "1:05:12"
    static func clock(_ seconds: TimeInterval) -> String {
        let total = Int(seconds.rounded(.down))
        let hours = total / 3600, minutes = total / 60 % 60, rest = total % 60
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
    }

    /// "17 Nov 2026", from a day as the server sends it ("2026-11-17"); nil when it isn't one. A day,
    /// not an instant: read and shown in UTC so it never slips to the day before.
    static func day(_ day: String, locale: Locale = .current) -> String? {
        let parts = day.split(separator: "-", omittingEmptySubsequences: false)
        guard day.count == 10, parts.map(\.count) == [4, 2, 2] else { return nil }
        let numbers = parts.compactMap { Int($0) }
        guard numbers.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let components = DateComponents(year: numbers[0], month: numbers[1], day: numbers[2])
        // The calendar rolls an impossible day over ("02-31" is 3 March): only a day it keeps as given is one.
        guard let date = calendar.date(from: components),
              calendar.dateComponents([.year, .month, .day], from: date) == components else { return nil }
        return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale, calendar: calendar, timeZone: .gmt))
    }

    /// A temperature read in degrees Celsius, in them everywhere, as a processor's is given: "60°C".
    static func degrees(_ celsius: Double) -> String {
        Measurement(value: celsius, unit: UnitTemperature.celsius)
            .formatted(.measurement(width: .abbreviated, usage: .asProvided, numberFormatStyle: .number.precision(.fractionLength(0))))
    }

    static func percent(_ value: Double) -> String {
        // What isn't done never rounds up to all of it.
        (value < 1 ? min(value, 0.99) : value).formatted(.percent.precision(.fractionLength(0)))
    }
}
