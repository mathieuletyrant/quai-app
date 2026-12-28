import SwiftUI

typealias UpcomingItem = Components.Schemas.UpcomingItem

extension Components.Schemas.UpcomingItem: Identifiable {}

extension Components.Schemas.UpcomingItem {
    /// It arrives (a release) rather than goes (a deletion, a removal, a seed cleanup).
    var isComing: Bool { kind == .releaseDay }

    /// A row without a poster: what comes in the releases' blue, what goes in the To fix orange.
    var tint: Color { isComing ? Palette.releases : Palette.toFix }

    /// The colour of the service that does it: its row's dot, and its dot on a week.
    var serviceColor: Color { ServiceLook.color(service.rawValue) }

    /// "Severance · S02E05", "Dune", "14 torrents"
    var headline: String { episode.map { "\(title) · \($0)" } ?? title }

    /// The symbol a row without a poster shows.
    var symbol: String {
        switch kind {
        case .releaseDay: episode == nil ? "film" : "tv"
        case .plannedDeletion: "trash"
        case .stuckRemoval: "xmark.bin"
        case .seedCleanup: "arrow.up.arrow.down"
        }
    }

    /// A deletion or a stuck removal opens To fix, while it lists its card.
    var opensFix: Bool { fixId != nil }

    /// After the date: "· +24.49 GB", when the space surely comes back.
    var freedText: String? { freesBytes.map { "· +" + Format.bytes($0) } }

    /// A row opens something: its title, or To fix.
    var opens: Bool { opensFix || libraryId != nil }
}

/// What the screen shows: everything, what arrives, or what goes.
enum UpcomingFilter: Hashable, CaseIterable {
    case all, coming, going

    /// "All", "Coming", "Going".
    var label: String {
        switch self {
        case .all: String(localized: "All.upcoming", defaultValue: "All")
        case .coming: String(localized: "Coming")
        case .going: String(localized: "Going")
        }
    }

    func includes(_ item: UpcomingItem) -> Bool {
        switch self {
        case .all: true
        case .coming: item.isComing
        case .going: !item.isComing
        }
    }
}

/// When a row happens, in words, and which part of the screen it goes in, in the home's time zone:
/// today, this week (the rest of the calendar week, Monday to Sunday), this month (the rest of the
/// calendar month), then one part per month, its name with the year when it isn't this year's.
/// Days and months are named in the app's language.
struct UpcomingSchedule {
    let now: Date
    let timeZone: TimeZone

    enum Period: Hashable, Comparable {
        case today, thisWeek, thisMonth
        /// A later calendar month: `month` 1 to 12.
        case month(year: Int, month: Int)
        case byRatio

        /// Parts in screen order, months in date order.
        private var rank: (Int, Int) {
            switch self {
            case .today: (0, 0)
            case .thisWeek: (1, 0)
            case .thisMonth: (2, 0)
            case let .month(year, month): (3, year * 12 + month)
            case .byRatio: (4, 0)
            }
        }

        static func < (lhs: Period, rhs: Period) -> Bool { lhs.rank < rhs.rank }

        /// Its rows sit under a month's name.
        var isMonth: Bool {
            if case .month = self { return true }
            return false
        }
    }

    /// Made once for the schedule: each row asks it several questions.
    let calendar: Calendar
    private let formatters: Formatters

    init(now: Date = .now, timeZone identifier: String) {
        self.now = now
        timeZone = TimeZone(identifier: identifier) ?? .current
        calendar = Self.calendar(in: timeZone)
        formatters = Formatters(timeZone: timeZone)
    }

    /// The app's language ("en", "fr"), not the iPhone's region: its names for days and months, and
    /// nothing of the iPhone's own 12 or 24 hour choice, so a time stays "21:00".
    private static var language: Locale {
        Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en")
    }

    private static func calendar(in timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = language
        // A week runs Monday to Sunday (ISO 8601); English alone would start it on Sunday.
        calendar.firstWeekday = 2
        calendar.minimumDaysInFirstWeek = 4
        return calendar
    }

    /// Days from today to the date's day: 0 today (or already past), 1 tomorrow.
    private func daysAhead(_ date: Date) -> Int {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
        return max(0, days)
    }

    func period(_ item: UpcomingItem) -> Period {
        guard let at = item.at else { return .byRatio }
        let date = Date(timeIntervalSince1970: at)
        let days = daysAhead(date)
        if days == 0 { return .today }
        // The calendar week, not the next 7 days: next Monday's rows aren't "this week".
        if calendar.isDate(date, equalTo: now, toGranularity: .weekOfYear) { return .thisWeek }
        if calendar.isDate(date, equalTo: now, toGranularity: .month) { return .thisMonth }
        let parts = calendar.dateComponents([.year, .month], from: date)
        return .month(year: parts.year ?? 0, month: parts.month ?? 1)
    }

    /// "Today", "This week", "This month", then "January", or "October 2027" outside this year.
    func title(_ period: Period) -> String {
        switch period {
        case .today: return String(localized: "Today")
        case .thisWeek: return String(localized: "This week")
        case .thisMonth: return String(localized: "This month")
        case .byRatio: return String(localized: "When the ratio is reached")
        case let .month(year, month):
            // A title: French names its months in lowercase.
            let name = calendar.standaloneMonthSymbols[month - 1].localizedCapitalized
            return year == calendar.component(.year, from: now) ? name : "\(name) \(year)"
        }
    }

    /// Today the time ("21:00"), else the day ("Thu Nov 26"), a range on one line ("Thu–Sun, Nov 26–29").
    /// Under a month's name a range can drop its weekdays (`weekdays: false`, "Oct 28–31"): the row has
    /// little room left. It follows "Sonarr · " in a row, so its own words are lowercase: "out today", "earliest 14:30".
    func when(_ item: UpcomingItem, weekdays: Bool = true) -> String {
        guard let at = item.at else { return String(localized: "no date: by ratio") }
        let date = Date(timeIntervalSince1970: at)
        // A week of seed cleanups starting today still says its days.
        if let until = item.until.map(Date.init(timeIntervalSince1970:)), !calendar.isDate(date, inSameDayAs: until) {
            return earliest(item, range(date, until, weekdays: weekdays))
        }
        if daysAhead(date) == 0 {
            if item.timed { return earliest(item, format("HH:mm", date)) }
            if item.isComing { return String(localized: "out today") }
            return item.earliest ? String(localized: "earliest today") : String(localized: "today")
        }
        // The pattern is a text of its own: each language orders a day its way ("Thu Nov 26", "jeu. 26 nov.").
        return earliest(item, format(String(localized: "EEE MMM d"), date))
    }

    /// "earliest 14:30", "earliest Mon Nov 30": a time or a day that may still move back; as it is otherwise.
    func earliest(_ item: UpcomingItem, _ time: String) -> String {
        item.earliest ? String(localized: "earliest \(time)") : time
    }

    /// "Thu–Sun, Nov 26–29"; across months "Mon Nov 30 – Sun Dec 6". Without weekdays "Nov 26–29", "Nov 30 – Dec 6".
    func range(_ start: Date, _ end: Date, weekdays: Bool = true) -> String {
        let day = weekdays ? String(localized: "EEE MMM d") : String(localized: "MMM d")
        guard calendar.isDate(start, equalTo: end, toGranularity: .month) else {
            return "\(format(day, start)) – \(format(day, end))"
        }
        // The month's place is the language's: "Nov 26–29", "26–29 nov.".
        let month = format("MMM", start), first = format("d", start), last = format("d", end)
        let days = String(localized: "\(month) \(first)–\(last)")
        return weekdays ? "\(format("EEE", start))–\(format("EEE", end)), \(days)" : days
    }

    func format(_ pattern: String, _ date: Date) -> String {
        formatters.string(pattern, date)
    }

    /// One formatter per pattern, kept by the schedule: a DateFormatter costs far more to make than to use.
    private final class Formatters {
        private let timeZone: TimeZone
        private var byPattern: [String: DateFormatter] = [:]

        init(timeZone: TimeZone) { self.timeZone = timeZone }

        func string(_ pattern: String, _ date: Date) -> String {
            if let formatter = byPattern[pattern] { return formatter.string(from: date) }
            let formatter = DateFormatter()
            formatter.locale = UpcomingSchedule.language
            formatter.timeZone = timeZone
            formatter.dateFormat = pattern
            byPattern[pattern] = formatter
            return formatter.string(from: date)
        }
    }

    /// The rows of one part of the screen.
    struct PeriodRows: Identifiable {
        let period: Period
        let title: String
        let items: [UpcomingItem]
        var id: Period { period }
    }

    /// The items by part of the screen, in order, each in date order.
    func periods(_ items: [UpcomingItem]) -> [PeriodRows] {
        Dictionary(grouping: items) { period($0) }
            .sorted { $0.key < $1.key }
            .map { PeriodRows(period: $0.key, title: title($0.key), items: $0.value) }
    }

    /// The first `count` items by date, today's included (a cleanup waiting on a ratio has no date: left out).
    func soonest(_ items: [UpcomingItem], count: Int) -> [UpcomingItem] {
        Array(items.filter { $0.at != nil }.sorted { ($0.at ?? 0) < ($1.at ?? 0) }.prefix(count))
    }

    /// How many come and how many go by Sunday: the small Upcoming tile.
    func thisWeek(_ items: [UpcomingItem]) -> (coming: Int, going: Int) {
        let week = items.filter { [.today, .thisWeek].contains(period($0)) }
        let coming = week.filter(\.isComing).count
        return (coming, week.count - coming)
    }

    /// The word under how many come, or go: French has a plural for each.
    static func comingWord(_ count: Int) -> String {
        count == 1 ? String(localized: "coming.one", defaultValue: "coming") : String(localized: "coming")
    }

    static func goingWord(_ count: Int) -> String {
        count == 1 ? String(localized: "going.one", defaultValue: "going") : String(localized: "going")
    }

    /// What goes by Sunday, in a few words: "1 Reclaimerr deletion this week", "2 deletions this week" when two
    /// services plan them, "3 going this week". Each a whole sentence, its plural in the catalog.
    func goingThisWeek(_ items: [UpcomingItem]) -> String? {
        let going = items.filter { !$0.isComing && [.today, .thisWeek].contains(period($0)) }
        guard !going.isEmpty else { return nil }
        let count = going.count
        guard going.allSatisfy({ $0.kind == .plannedDeletion }) else { return String(localized: "\(count) going this week") }
        guard Set(going.map(\.service)).count == 1 else { return String(localized: "\(count) deletions this week") }
        let service = going[0].service.name
        return String(localized: "\(count) \(service) deletions this week")
    }
}

extension Components.Schemas.UpcomingService {
    var name: String {
        switch self {
        case .radarr: "Radarr"
        case .sonarr: "Sonarr"
        case .reclaimerr: "Reclaimerr"
        case .maintainerr: "Maintainerr"
        case .cleanuparr: "Cleanuparr"
        case .qbittorrent: "qBittorrent"
        case .transmission: "Transmission"
        case .deluge: "Deluge"
        case .rtorrent: "rTorrent"
        }
    }

    /// A download client: what it didn't answer is its torrents, not plans.
    var isDownloadClient: Bool { [.qbittorrent, .transmission, .deluge, .rtorrent].contains(self) }
}
