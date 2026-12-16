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

    /// A deletion or a stuck removal opens its To fix card.
    var opensFix: Bool { fixId != nil }

    /// After the date: "· +24.49 GB", when the space surely comes back.
    var freedText: String? { freesBytes.map { "· +" + Format.bytes($0) } }

    /// A row opens something: To fix, or the title of a release.
    var opens: Bool { opensFix || libraryId != nil }
}

/// What the screen shows: everything, what arrives, or what goes.
enum UpcomingFilter: Hashable {
    case all, coming, going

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

    private static func calendar(in timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = Locale(identifier: "en_US_POSIX")
        // A week runs Monday to Sunday (ISO 8601); en_US_POSIX alone would start it on Sunday.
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
        case .today: return "Today"
        case .thisWeek: return "This week"
        case .thisMonth: return "This month"
        case .byRatio: return "When the ratio is reached"
        case let .month(year, month):
            let name = calendar.standaloneMonthSymbols[month - 1]
            return year == calendar.component(.year, from: now) ? name : "\(name) \(year)"
        }
    }

    /// Today the time ("21:00"), else the day ("Thu Nov 26"), a range on one line ("Thu–Sun, Nov 26–29").
    /// Under a month's name a range can drop its weekdays (`weekdays: false`, "Oct 28–31"): the row has
    /// little room left. It follows "Sonarr · " in a row, so its own words are lowercase: "out today", "earliest 14:30".
    func when(_ item: UpcomingItem, weekdays: Bool = true) -> String {
        guard let at = item.at else { return "no date: by ratio" }
        let date = Date(timeIntervalSince1970: at)
        let earliest = item.earliest ? "earliest " : ""
        // A week of seed cleanups starting today still says its days.
        if let until = item.until.map(Date.init(timeIntervalSince1970:)), !calendar.isDate(date, inSameDayAs: until) {
            return earliest + range(date, until, weekdays: weekdays)
        }
        if daysAhead(date) == 0 {
            if item.timed { return earliest + format("HH:mm", date) }
            return item.isComing ? "out today" : earliest + "today"
        }
        return earliest + format("EEE MMM d", date)
    }

    /// "Thu–Sun, Nov 26–29"; across months "Mon Nov 30 – Sun Dec 6". Without weekdays "Nov 26–29", "Nov 30 – Dec 6".
    func range(_ start: Date, _ end: Date, weekdays: Bool = true) -> String {
        let day = weekdays ? "EEE MMM d" : "MMM d"
        guard calendar.isDate(start, equalTo: end, toGranularity: .month) else {
            return "\(format(day, start)) – \(format(day, end))"
        }
        let days = "\(format("MMM d", start))–\(format("d", end))"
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
            formatter.locale = Locale(identifier: "en_US_POSIX")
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

    /// What goes by Sunday, in a few words: "1 Reclaimerr deletion this week", "3 going this week".
    func goingThisWeek(_ items: [UpcomingItem]) -> String? {
        let going = items.filter { !$0.isComing && [.today, .thisWeek].contains(period($0)) }
        guard !going.isEmpty else { return nil }
        if going.allSatisfy({ $0.kind == .plannedDeletion }) {
            return going.count == 1 ? "1 Reclaimerr deletion this week" : "\(going.count) Reclaimerr deletions this week"
        }
        return "\(going.count) going this week"
    }
}

/// Upcoming: what the stack will do on its own, by date. What comes (Radarr's and Sonarr's
/// releases, 14 days) and what goes (Reclaimerr's deletions, Cleanuparr's removals and seed
/// cleanups), with the space that really comes back. Read only: a deletion or a removal opens To fix.
/// As a list by period or as a calendar week by week, the iPhone's choice (GLOSSARY: Upcoming's view).
struct UpcomingView: View {
    @Environment(Connection.self) private var connection
    @AppStorage(UpcomingShownAs.storageKey) private var shownAs = UpcomingShownAs.list
    @State private var filter: UpcomingFilter = .all
    /// The week the calendar is on: 0 is this week.
    @State private var week = 0
    @State private var selected: LibraryItem?

    private var items: [UpcomingItem] { connection.upcoming?.items ?? [] }
    private var shown: [UpcomingItem] { items.filter(filter.includes) }
    private var schedule: UpcomingSchedule { UpcomingSchedule(timeZone: connection.upcoming?.timeZone ?? TimeZone.current.identifier) }
    private var hasGoing: Bool { items.contains { !$0.isComing } }

    private var summary: String? {
        guard connection.upcoming != nil else { return nil }
        let coming = items.filter(\.isComing).count
        let going = items.count - coming
        if items.isEmpty { return "Nothing planned" }
        return "\(coming) coming · \(going) going"
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "Upcoming", subtitle: summary) { UpcomingShownAsToggle(shownAs: $shownAs) }
        } content: {
            if let error = connection.upcomingError {
                MessageTile(title: "Can't load what's coming", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            ForEach(notes, id: \.self) { note in
                Text(note)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 4)
            }
            if hasGoing || filter != .all {
                HStack(spacing: 8) {
                    Chip(title: "All", selected: filter == .all) { filter = .all }
                    Chip(title: "Coming", selected: filter == .coming) { filter = .coming }
                    Chip(title: "Going", selected: filter == .going) { filter = .going }
                }
            }
            if connection.awaits(connection.upcoming, failure: connection.upcomingError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if connection.upcoming != nil, shown.isEmpty {
                MessageTile(title: "Nothing planned", message: emptyMessage, systemImage: "calendar", color: Palette.releases)
            }
            // One schedule and one pass over the Library for every row.
            let schedule = schedule
            let titles = libraryTitles(for: shown)
            if shownAs == .list {
                list(schedule, titles: titles)
            } else if !shown.isEmpty {
                UpcomingCalendar(schedule: schedule, items: shown, week: $week) { item, when in
                    row(item, when: when, titles: titles)
                }
            }
        }
        .refreshable {
            await connection.loadUpcoming(now: true)
            if connection.library == nil { await connection.loadLibrary() }
        }
        .task {
            await connection.loadUpcoming()
            if connection.library == nil { await connection.loadLibrary() }
        }
        .sheet(item: $selected) { title in
            TitleSheet { TitleDetailView(item: title) }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    /// The list: one part per period, its rows in date order.
    private func list(_ schedule: UpcomingSchedule, titles: [String: LibraryItem]) -> some View {
        ForEach(schedule.periods(shown)) { group in
            GroupedSection(header: group.title) {
                ForEach(group.items) { item in
                    row(item, when: schedule.when(item, weekdays: !group.period.isMonth), titles: titles)
                }
            }
        }
    }

    /// One row, opening what it can: To fix, its title in the Library, or nothing.
    @ViewBuilder private func row(_ item: UpcomingItem, when: String, titles: [String: LibraryItem]) -> some View {
        if item.opensFix {
            NavigationLink { FixesView() } label: { UpcomingRow(item: item, when: when) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens To fix")
        } else if let title = item.libraryId.flatMap({ titles[$0] }) {
            Button { selected = title } label: { UpcomingRow(item: item, when: when) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens it in the Library")
        } else {
            UpcomingRow(item: item, when: when, opens: false)
        }
    }

    /// The rows' titles in the Library, by id, once the Library is loaded: one pass over its
    /// thousands of titles, not one per row.
    private func libraryTitles(for items: [UpcomingItem]) -> [String: LibraryItem] {
        let ids = Set(items.compactMap(\.libraryId))
        guard !ids.isEmpty, let library = connection.library?.items else { return [:] }
        var titles: [String: LibraryItem] = [:]
        for title in library where ids.contains(title.id) {
            titles[title.id] = title
        }
        return titles
    }

    private var emptyMessage: String {
        switch filter {
        case .all: "Nothing coming or going in the next 14 days."
        case .coming: "Nothing out in the next 14 days."
        case .going: "Nothing going. Reclaimerr and Cleanuparr plan nothing."
        }
    }

    /// What's missing from the list, and why.
    private var notes: [String] {
        guard let upcoming = connection.upcoming else { return [] }
        var notes: [String] = []
        let since = upcoming.unavailableSince ?? []
        // A silent service keeps what it planned last: the note says since when.
        for service in upcoming.unavailable {
            let what = service.isDownloadClient ? "its torrents" : "its plans"
            if let at = since.first(where: { $0.service == service })?.since {
                let time = Date(timeIntervalSince1970: at).formatted(date: .omitted, time: .shortened)
                notes.append("\(service.name) didn't answer since \(time): \(what) are as they were then. Pull to try again.")
            } else if service.isDownloadClient {
                notes.append("\(service.name) didn't answer: some of the space back is unknown.")
            } else {
                notes.append("\(service.name) didn't answer: \(what) are missing. Pull to try again.")
            }
        }
        if upcoming.homeOutdated {
            notes.append("Update Quai Home to see seed cleanups.")
        }
        return notes
    }
}

extension Components.Schemas.UpcomingService {
    var name: String {
        switch self {
        case .radarr: "Radarr"
        case .sonarr: "Sonarr"
        case .reclaimerr: "Reclaimerr"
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

/// One row: its poster, the title, then who does it and when, and the space it gives back.
struct UpcomingRow: View {
    let item: UpcomingItem
    let when: String
    var compact = false
    var opens = true

    private var posterWidth: CGFloat { compact ? 32 : 40 }

    var body: some View {
        HStack(spacing: 12) {
            PosterThumbnail(url: PosterSize.small.url(item.posterUrl), width: posterWidth, cornerRadius: posterWidth * 0.2) {
                SymbolSquare(systemImage: item.symbol, color: item.tint, size: posterWidth)
            }
            .frame(width: posterWidth, height: posterWidth * 1.5)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(item.title)
                        .oneLineUnlessLarge()
                    if let episode = item.episode {
                        Text("· \(episode)")
                            .lineLimit(1)
                            .fixedSize()
                    }
                }
                .font(compact ? QuaiFont.subheadline.weight(.semibold) : QuaiFont.bodyEmphasized)
                .foregroundStyle(Palette.primaryText)
                HStack(spacing: 4) {
                    ServiceLine(services: [item.service.rawValue], detail: Text(when).monospacedDigit())
                    if let freesBytes = item.freesBytes, let freedText = item.freedText {
                        Text(freedText)
                            .font(QuaiFont.caption.monospacedDigit())
                            .fontWeight(.semibold)
                            .foregroundStyle(Palette.ok)
                            .lineLimit(1)
                            .accessibilityLabel("frees \(Format.bytes(freesBytes))")
                    }
                }
            }
            Spacer(minLength: 8)
            if item.opens, opens, !compact {
                Image(systemName: "chevron.right")
                    .font(.system(.footnote, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .padding(.horizontal, compact ? 0 : 14)
        .padding(.vertical, compact ? 0 : 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
