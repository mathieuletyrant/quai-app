import SwiftUI

/// Upcoming: what the stack will do on its own, by date. What comes (Radarr's and Sonarr's
/// releases, 14 days) and what goes (Reclaimerr's and Maintainerr's deletions, Cleanuparr's removals and seed
/// cleanups), with the space that really comes back. Read only: a row opens its title, and a deletion or a
/// removal To fix too, while it lists it.
/// As a list by period or as a calendar week by week, the iPhone's choice (GLOSSARY: Upcoming's view).
struct UpcomingView: View {
    @Environment(Connection.self) private var connection
    @AppStorage(UpcomingShownAs.storageKey) private var shownAs = UpcomingShownAs.list
    @State private var filter: UpcomingFilter = .all
    /// The week the calendar is on: 0 is this week.
    @State private var week = 0
    @State private var selected: LibraryItem?
    /// To fix, from a row's long press.
    @State private var opensFixes = false

    private var items: [UpcomingItem] { connection.upcoming?.items ?? [] }
    private var shown: [UpcomingItem] { items.filter(filter.includes) }
    private var schedule: UpcomingSchedule { UpcomingSchedule(timeZone: connection.upcoming?.timeZone ?? TimeZone.current.identifier) }
    private var hasGoing: Bool { items.contains { !$0.isComing } }

    private var summary: String? {
        guard connection.upcoming != nil else { return nil }
        let coming = items.filter(\.isComing).count
        let going = items.count - coming
        if items.isEmpty { return String(localized: "Nothing planned") }
        return String(localized: "\(coming) coming") + " · " + String(localized: "\(going) going")
    }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Upcoming"), subtitle: summary) { UpcomingShownAsToggle(shownAs: $shownAs) }
        } content: {
            ReadStates(\.upcoming, failing: String(localized: "Can't load what's coming"), isEmpty: shown.isEmpty) {
                ForEach(notes, id: \.self) { note in
                    ScreenNote(note)
                }
                if hasGoing || filter != .all {
                    SegmentedPicker(title: String(localized: "Show"), selection: $filter, options: UpcomingFilter.allCases, label: \.label)
                }
            } empty: {
                MessageTile(title: String(localized: "Nothing planned"), message: emptyMessage, systemImage: "calendar", color: Palette.releases)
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
            if !connection.isRead(\.library) { await connection.loadLibrary() }
        }
        .task {
            await connection.loadUpcoming()
            if !connection.isRead(\.library) { await connection.loadLibrary() }
        }
        .navigationDestination(isPresented: $opensFixes) { FixesView() }
        .sheet(item: $selected) { title in
            TitleSheet { TitleDetailView(item: title) }
                .titleSheetSize()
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

    /// One row, opening what it can: its title in the Library (with To fix on its long press, while
    /// To fix lists it), To fix, or nothing.
    @ViewBuilder private func row(_ item: UpcomingItem, when: String, titles: [String: LibraryItem]) -> some View {
        if let title = item.libraryId.flatMap({ titles[$0] }) {
            Button { selected = title } label: { UpcomingRow(item: item, when: when) }
                .buttonStyle(.plain)
                .contextMenu {
                    if item.opensFix {
                        Button("Open To fix", systemImage: "wrench.adjustable") { opensFixes = true }
                    }
                }
                .accessibilityHint("Opens it in the Library")
        } else if item.opensFix {
            NavigationLink { FixesView() } label: { UpcomingRow(item: item, when: when) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens To fix")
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
        case .all: String(localized: "Nothing coming or going in the next 14 days.")
        case .coming: String(localized: "Nothing out in the next 14 days.")
        case .going: String(localized: "Nothing going. Nothing is planned.")
        }
    }

    /// What's missing from the list, and why.
    private var notes: [String] {
        guard let upcoming = connection.upcoming else { return [] }
        var notes: [String] = []
        let since = upcoming.unavailableSince ?? []
        // A silent service keeps what it planned last: the note says since when.
        for service in upcoming.unavailable {
            // Its instances (GLOSSARY) with a name of their own have an entry each.
            let entries = since.filter { $0.service == service }
            for entry in entries {
                let name = entry.name ?? service.name
                let time = Date(timeIntervalSince1970: entry.since).formatted(date: .omitted, time: .shortened)
                // A download client's are its torrents, another service's its plans.
                if service.isDownloadClient {
                    notes.append(String(localized: "\(name) didn't answer since \(time): its torrents are as they were then. Pull to try again."))
                } else {
                    notes.append(String(localized: "\(name) didn't answer since \(time): its plans are as they were then. Pull to try again."))
                }
            }
            guard entries.isEmpty else { continue }
            let name = service.name
            if service.isDownloadClient {
                notes.append(String(localized: "\(name) didn't answer: some of the space back is unknown."))
            } else {
                notes.append(String(localized: "\(name) didn't answer: its plans are missing. Pull to try again."))
            }
        }
        if upcoming.homeOutdated {
            notes.append(String(localized: "Update Quai Home to see seed cleanups."))
        }
        return notes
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
