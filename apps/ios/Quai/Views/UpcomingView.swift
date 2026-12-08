import SwiftUI

typealias UpcomingItem = Components.Schemas.UpcomingItem

extension Components.Schemas.UpcomingItem: Identifiable {}

extension Components.Schemas.UpcomingItem {
    /// It arrives (a release) rather than goes (a deletion, a removal, a seed cleanup).
    var isComing: Bool { kind == .releaseDay }

    /// The service's color over the title: what comes in the releases' blue, what goes in the To fix orange.
    var tint: Color { isComing ? Palette.releases : Palette.toFix }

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

/// When a row happens, in words, and which part of the screen it goes in: days counted from
/// today in the home's time zone (the next 7 are this week, the rest of the calendar month this
/// month), then one part per month, its name with the year when it isn't this year's.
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

    init(now: Date = .now, timeZone identifier: String) {
        self.now = now
        timeZone = TimeZone(identifier: identifier) ?? .current
    }

    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = Locale(identifier: "en_US_POSIX")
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
        if days < 7 { return .thisWeek }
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

    private func format(_ pattern: String, _ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = pattern
        return formatter.string(from: date)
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

    /// How many come and how many go in the next 7 days: the small Upcoming tile.
    func thisWeek(_ items: [UpcomingItem]) -> (coming: Int, going: Int) {
        let week = items.filter { [.today, .thisWeek].contains(period($0)) }
        let coming = week.filter(\.isComing).count
        return (coming, week.count - coming)
    }

    /// What goes in the next 7 days, in a few words: "1 Reclaimerr deletion this week", "3 going this week".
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
struct UpcomingView: View {
    @Environment(Connection.self) private var connection
    @State private var filter: UpcomingFilter = .all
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
            ScreenHeader(title: "Upcoming", subtitle: summary)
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
            ForEach(schedule.periods(shown)) { group in
                GroupedSection(header: group.title) {
                    ForEach(group.items) { item in
                        let when = schedule.when(item, weekdays: !group.period.isMonth)
                        if item.opensFix {
                            NavigationLink { FixesView() } label: { UpcomingRow(item: item, when: when) }
                                .buttonStyle(.plain)
                                .accessibilityHint("Opens To fix")
                        } else if let title = libraryItem(item) {
                            Button { selected = title } label: { UpcomingRow(item: item, when: when) }
                                .buttonStyle(.plain)
                                .accessibilityHint("Opens it in the Library")
                        } else {
                            UpcomingRow(item: item, when: when, opens: false)
                        }
                    }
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
            TitleDetailView(item: title)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    /// The release's title in the Library, once the Library is loaded.
    private func libraryItem(_ item: UpcomingItem) -> LibraryItem? {
        guard let id = item.libraryId else { return nil }
        return connection.library?.items.first { $0.id == id }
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
        for service in upcoming.unavailable where service != .qbittorrent {
            // Reclaimerr's and Cleanuparr's plans are the To fix list's: kept as they were while silent.
            if let at = since.first(where: { $0.service.rawValue == service.rawValue })?.since {
                let time = Date(timeIntervalSince1970: at).formatted(date: .omitted, time: .shortened)
                notes.append("\(service.name) didn't answer since \(time): its plans are as they were then. Pull to try again.")
            } else {
                notes.append("\(service.name) didn't answer: its plans are missing. Pull to try again.")
            }
        }
        if upcoming.unavailable.contains(.qbittorrent) {
            notes.append("qBittorrent didn't answer: some of the space back is unknown.")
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
        }
    }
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
                        .lineLimit(1)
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
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .padding(.horizontal, compact ? 0 : 14)
        .padding(.vertical, compact ? 0 : 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// One side of the small Upcoming tile: how many, large, and what they do.
private struct WeekCount: View {
    let count: Int
    let label: String
    let color: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(count)")
                .font(.system(size: 40, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(count == 0 ? Palette.tertiaryText : color)
            Text(label)
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
        }
    }
}

/// The Home's Upcoming tile: large, the three soonest rows, whatever their day, and what goes this
/// week; small, how many come and how many go this week. Hidden when nothing is planned.
struct UpcomingTile: View {
    let upcoming: Components.Schemas.Upcoming
    var small = false

    private var schedule: UpcomingSchedule { UpcomingSchedule(timeZone: upcoming.timeZone) }
    private var soonest: [UpcomingItem] { schedule.soonest(upcoming.items, count: 3) }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    /// The week counted: what comes in the releases' blue, what goes in the To fix orange; a side
    /// with none in grey.
    private var smallBody: some View {
        let week = schedule.thisWeek(upcoming.items)
        return SquareTile {
            // Under the title, not beside it: half the Home's width has no room for both on a line.
            VStack(alignment: .leading, spacing: 2) {
                TileLabel(title: "Upcoming", systemImage: "calendar", color: Palette.releases)
                Text("This week")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            HStack(alignment: .top, spacing: 20) {
                WeekCount(count: week.coming, label: "coming", color: Palette.releases)
                WeekCount(count: week.going, label: "going", color: Palette.toFix)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's coming and going")
    }

    private var largeBody: some View {
        Tile {
            HStack {
                TileLabel(title: "Upcoming", systemImage: "calendar", color: Palette.releases)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
            VStack(alignment: .leading, spacing: 10) {
                ForEach(soonest) { item in
                    UpcomingRow(item: item, when: schedule.when(item), compact: true)
                }
            }
            if let going = schedule.goingThisWeek(upcoming.items) {
                Label(going, systemImage: "trash")
                    .font(QuaiFont.caption.weight(.semibold))
                    .foregroundStyle(Palette.toFix)
                    .labelStyle(.titleAndIcon)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's coming and going")
    }
}
