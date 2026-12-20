import Charts
import SwiftUI

extension Components.Schemas.TrackerRatio: Identifiable {
    var id: String { tracker }
}

extension Components.Schemas.RatioReading {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

/// A ratio's change over the period: the card says it whole, the tile its amount.
struct RatioChange: Equatable {
    /// "+0.18", "−0.05"; empty when too small to show in hundredths.
    let amount: String
    /// "this month".
    let span: String
    /// Up: said in the accent; down or flat: in secondary text.
    let isUp: Bool

    /// "+0.18 this month", "−0.05 this week", "No change this year".
    var text: String { amount.isEmpty ? "No change \(span)" : "\(amount) \(span)" }
}

extension Components.Schemas.TrackerRatio {
    /// Freeleech at its last reading, a reading that still stands (GLOSSARY: Freeleech).
    var isFreeleech: Bool { freeleech == true && notRead == nil }

    /// The tile's figure: "2.41"; "Not read" when the last read failed and none came before; "Not yet" before the first.
    var tileRatio: String {
        if let ratio { return Format.ratio(ratio) }
        return notRead == nil ? "Not yet" : "Not read"
    }

    /// The last reading's ratio less the period's first; nil under two readings.
    func change(over period: StoragePeriod, locale: Locale = .current) -> RatioChange? {
        guard readings.count > 1, let first = readings.first, let last = readings.last else { return nil }
        // In hundredths, as the ratio shows: a change too small to show is no change.
        let hundredths = ((last.ratio - first.ratio) * 100).rounded()
        if hundredths == 0 { return RatioChange(amount: "", span: period.span, isUp: false) }
        let sign = hundredths > 0 ? "+" : "−"
        let amount = "\(sign)\(Format.ratio(abs(hundredths) / 100, locale: locale))"
        return RatioChange(amount: amount, span: period.span, isUp: hundredths > 0)
    }

    /// How its ratio moved over the day of this date: the day's last reading less the one before
    /// the day began; nil without a reading on each side of it.
    func change(onDayOf date: Date, calendar: Calendar = .current) -> Double? {
        let start = calendar.startOfDay(for: date)
        guard let end = calendar.date(byAdding: .day, value: 1, to: start),
              let before = readings.last(where: { $0.date <= start }) ?? readings.first(where: { $0.date < end }),
              let after = readings.last(where: { $0.date < end }),
              after.at > before.at
        else { return nil }
        return after.ratio - before.ratio
    }

    /// Its indexer is disabled in Prowlarr (GLOSSARY: Tracker): Radarr and Sonarr don't download from it.
    var isDisabled: Bool { disabled == true }

    /// Its indexer's state (GLOSSARY); from a Quai Home that doesn't say it, disabled at most.
    var shownState: IndexerState? { indexerState ?? (isDisabled ? IndexerState(state: .disabled) : nil) }

    /// Under the tile's ratio: "Failing", "Not read" (in the to-fix color), "Disabled", or the change over the tile's period; nothing without one.
    func tileNote(locale: Locale = .current) -> (text: String, color: Color)? {
        if let state = shownState, state.isFailing { return (state.word, TileInk.alert) }
        if notRead != nil { return ("Not read", Palette.toFix) }
        if isDisabled { return ("Disabled", TileInk.muted) }
        guard let change = change(over: TrackersTile.period, locale: locale), !change.amount.isEmpty else { return nil }
        return (change.amount, change.isUp ? Palette.ok : TileInk.muted)
    }

    /// The tracker refused its key, the one failure a new key settles. Told by Quai Home's own words, as every version says them.
    var isKeyRefused: Bool { notRead?.reason.hasPrefix("Key refused") == true }

    /// At the card's foot while its ratio isn't read: "Key refused", the HTTP status left out.
    var notReadLine: String? {
        isKeyRefused ? "Key refused" : notRead?.reason
    }

    /// Under it: "Last read 3 days ago"; nil when it never was.
    var lastReadLine: String? {
        readAt.map { "Last read \(Date(timeIntervalSince1970: $0 / 1000).formatted(.relative(presentation: .named)))" }
    }

    /// At a disabled tracker's foot: "Disabled by Quai", with since when under it; by hand, "Disabled in Prowlarr".
    var disabledLine: String { disabledAt == nil ? "Disabled in Prowlarr" : "Disabled by Quai" }

    /// "Since Dec 1"; nil when it was disabled by hand.
    func disabledSinceLine(locale: Locale = .current, timeZone: TimeZone = .current) -> String? {
        disabledAt.map { "Since \(Date(timeIntervalSince1970: $0 / 1000).day(locale: locale, timeZone: timeZone))" }
    }

    /// "↑ 4.82 TB uploaded  ↓ 2 TB downloaded", what the tracker gives of them; nil when neither.
    var transfer: String? {
        let parts = [
            uploadedBytes.map { "↑ \(Format.bytes($0)) uploaded" },
            downloadedBytes.map { "↓ \(Format.bytes($0)) downloaded" },
        ].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: "  ")
    }

    /// Its ratio over the period, as its chart draws it.
    var points: [ChartPoint] { readings.map { ChartPoint(date: $0.date, value: $0.ratio) } }

    /// The tracker gives its bonus points (GLOSSARY): its card has the Ratio and Bonus points tabs.
    var hasBonusPoints: Bool { bonusPoints != nil }

    /// Its bonus points over the period, as their chart draws them: the readings that have them.
    var bonusPointsCurve: [ChartPoint] {
        readings.compactMap { reading in reading.bonusPoints.map { ChartPoint(date: reading.date, value: $0) } }
    }

    /// Each pair of its readings that have bonus points, one after the other: a rise is earned, a drop spent.
    private var bonusPointsSteps: [(before: ChartPoint, after: ChartPoint)] {
        let curve = bonusPointsCurve
        return zip(curve, curve.dropFirst()).map { (before: $0, after: $1) }
    }

    /// What it earned over the period: the sum of its rises. Beyond 30 days a reading is its day's
    /// last, so what a day spent comes off what it earned that day.
    var bonusPointsEarned: Double {
        bonusPointsSteps.reduce(0) { $0 + max(0, $1.after.value - $1.before.value) }
    }

    /// Its drops of a point or more: spends. Under a point is the tracker's rounding, not a spend.
    private var bonusPointsSpendSteps: [(before: ChartPoint, after: ChartPoint)] {
        bonusPointsSteps.filter { $0.before.value - $0.after.value >= 1 }
    }

    /// What was spent over the period (upload credit, freeleech): the sum of its spends, those its chart marks.
    var bonusPointsSpent: Double {
        bonusPointsSpendSteps.reduce(0) { $0 + $1.before.value - $1.after.value }
    }

    /// Where its bonus points were spent: a hollow round on their chart.
    var bonusPointsSpends: [ChartPoint] { bonusPointsSpendSteps.map(\.after) }

    /// Under the Bonus points tab's figure: "+16,800 this month", "Nothing earned this week"; nil under
    /// two readings that have them.
    func bonusPointsChange(over period: StoragePeriod, locale: Locale = .current) -> String? {
        guard bonusPointsCurve.count > 1 else { return nil }
        let earned = bonusPointsEarned.rounded()
        return earned > 0 ? "+\(Format.count(earned, locale: locale)) \(period.span)" : "Nothing earned \(period.span)"
    }

    /// "−5,000 spent this month · 58 an hour · seeding 64": what the tracker gives of them, under its
    /// bonus points' chart (or seeding alone under its ratio's, when it gives no bonus points); nil when none.
    func seedNote(over period: StoragePeriod, locale: Locale = .current) -> String? {
        let spent = bonusPointsSpent.rounded()
        let parts = [
            spent > 0 ? "−\(Format.count(spent, locale: locale)) spent \(period.span)" : nil,
            bonusPointsPerHour.map { "\(Format.count($0, locale: locale)) an hour" },
            seeding.map { "seeding \(Format.count($0, locale: locale))" },
        ].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

extension Collection<Components.Schemas.TrackerRatio> {
    /// When the latest reading of any tracker was.
    var lastRead: Date? {
        compactMap(\.readAt).max().map { Date(timeIntervalSince1970: $0 / 1000) }
    }
}

extension URL {
    /// The console's address on one of its pages: "http://umbrel.local:3078/#trackers".
    func consolePage(_ page: String) -> URL {
        guard var parts = URLComponents(url: self, resolvingAgainstBaseURL: true) else { return self }
        parts.fragment = page
        return parts.url ?? self
    }
}

extension Date {
    /// When the last reading was: "at 10:00" today, "on Nov 30" another day.
    func readingTime(now: Date = .now, calendar: Calendar = .current) -> String {
        calendar.isDate(self, inSameDayAs: now)
            ? "at \(formatted(date: .omitted, time: .shortened))"
            : "on \(formatted(.dateTime.month(.abbreviated).day()))"
    }

    /// "Nov 28": the day alone.
    func day(locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        formatted(Date.FormatStyle(locale: locale, timeZone: timeZone).month(.abbreviated).day())
    }
}
