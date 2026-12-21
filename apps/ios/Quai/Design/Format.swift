import SwiftUI

enum Format {
    /// "12.4 MB/s"
    static func speed(_ bytesPerSecond: Double) -> String {
        Int64(bytesPerSecond).formatted(.byteCount(style: .file, spellsOutZero: false)) + "/s"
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
        guard seconds >= 60 else { return "< 1 min" }
        let rounded = Duration.seconds(Int64(seconds / 60) * 60)
        return "≈ " + rounded.formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
    }

    /// How long something has lasted (a seed time, a release's age), to the unit that matters: "5 hours", "41 days" (under two months), "7 months",
    /// "1 year 3 months"; `short` under a size: "5 h", "41 d", "7 mo", "1 y 3 mo".
    static func duration(_ seconds: Double, short: Bool = false) -> String {
        let hours = Int(min(max(seconds, 0), Double(Int.max / 2)) / 3600)
        let days = hours / 24
        func part(_ count: Int, _ unit: String, _ abbreviated: String) -> String {
            short ? "\(count) \(abbreviated)" : "\(count) \(unit)\(count == 1 ? "" : "s")"
        }
        if hours < 1 { return short ? "< 1 h" : "less than an hour" }
        if days < 1 { return part(hours, "hour", "h") }
        if days < 60 { return part(days, "day", "d") }
        // A year's last days are still its eleventh month: never "12 months".
        if days < 365 { return part(min(days / 30, 11), "month", "mo") }
        let years = part(days / 365, "year", "y"), months = min(days % 365 / 30, 11)
        return months == 0 ? years : years + " " + part(months, "month", "mo")
    }

    /// A title's runtime: "1h 36m", "45m"; nil when unknown.
    static func runtime(_ minutes: Int?) -> String? {
        guard let minutes, minutes > 0 else { return nil }
        return minutes < 60 ? "\(minutes)m" : "\(minutes / 60)h \(String(format: "%02d", minutes % 60))m"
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

    static func percent(_ value: Double) -> String {
        // What isn't done never rounds up to all of it.
        (value < 1 ? min(value, 0.99) : value).formatted(.percent.precision(.fractionLength(0)))
    }
}
