import SwiftUI

/// Upcoming's view, kept on the iPhone: the list by period, or the calendar week by week. The
/// screen and the Home tile each keep their own.
enum UpcomingShownAs: String, CaseIterable, Identifiable {
    case list, calendar
    /// The screen's choice.
    static let storageKey = "upcomingShownAs"
    /// The Home tile's choice.
    static let tileStorageKey = "upcomingTileShownAs"
    var id: Self { self }
    var label: String { self == .list ? String(localized: "List") : String(localized: "Calendar") }
    var systemImage: String { self == .list ? "list.bullet" : "calendar" }
}

/// One week of the calendar, Monday to Sunday: what each day has, and what takes the whole week
/// (a week of seed cleanups).
struct UpcomingWeek: Identifiable {
    struct Day: Identifiable {
        /// Its midnight, in the home's time zone.
        let date: Date
        /// "Mon"
        let weekday: String
        /// The day of the month.
        let number: Int
        let isToday: Bool
        /// Before today: on the strip, without rows.
        let isPast: Bool
        let items: [UpcomingItem]
        var id: Date { date }
    }

    /// Its Monday's midnight.
    let start: Date
    /// "This week", "Next week", then its days: "Dec 14–20".
    let title: String
    let days: [Day]
    /// What has no day of its own in the week: a range over several.
    let allWeek: [UpcomingItem]
    var id: Date { start }

    var items: [UpcomingItem] { allWeek + days.flatMap(\.items) }

    /// "5 coming · 2 going", a side with none left out; "Nothing planned" with neither.
    var summary: String {
        let coming = items.filter(\.isComing).count
        let going = items.count - coming
        let sides = [coming > 0 ? String(localized: "\(coming) coming") : nil, going > 0 ? String(localized: "\(going) going") : nil].compactMap(\.self)
        return sides.isEmpty ? String(localized: "Nothing planned") : sides.joined(separator: " · ")
    }

    /// The space that surely comes back over the week.
    var freesBytes: Double { items.compactMap(\.freesBytes).reduce(0, +) }

    /// "+24.49 GB", when any space comes back.
    var freedText: String? { freesBytes > 0 ? "+" + Format.bytes(freesBytes) : nil }

    /// Something goes over the whole week: the line under its strip.
    var goesAllWeek: Bool { allWeek.contains { !$0.isComing } }
}

extension UpcomingSchedule {
    /// A dated item's days, today at the earliest: what is already past shows today, as in the list.
    private struct Placed {
        let item: UpcomingItem
        let first: Date
        let last: Date
        var spansDays: Bool { last > first }
    }

    private func placed(_ item: UpcomingItem) -> Placed? {
        guard let at = item.at else { return nil }
        let today = calendar.startOfDay(for: now)
        let first = max(calendar.startOfDay(for: Date(timeIntervalSince1970: at)), today)
        let last = item.until.map { calendar.startOfDay(for: Date(timeIntervalSince1970: $0)) } ?? first
        return Placed(item: item, first: first, last: max(first, last))
    }

    /// The Monday of a day's week.
    private func weekStart(_ day: Date) -> Date {
        calendar.dateInterval(of: .weekOfYear, for: day)?.start ?? day
    }

    private func adding(days: Int, to day: Date) -> Date {
        calendar.date(byAdding: .day, value: days, to: day) ?? day
    }

    /// The Mondays of the weeks a range touches.
    private func weekStarts(_ placed: Placed) -> [Date] {
        var starts: [Date] = []
        var start = weekStart(placed.first)
        // A range is a week of seed cleanups; the cap only guards against a date gone wrong.
        while start <= placed.last, starts.count < 53 {
            starts.append(start)
            start = adding(days: 7, to: start)
        }
        return starts
    }

    /// The calendar: this week, always, then each later week with something in it, in order. A
    /// cleanup waiting on a ratio has no date: it is in no week.
    func weeks(_ items: [UpcomingItem]) -> [UpcomingWeek] {
        let dated = items.compactMap(placed)
        let onDay = Dictionary(grouping: dated.filter { !$0.spansDays }) { $0.first }
        let ranges = dated.filter(\.spansDays)
        let thisWeek = weekStart(calendar.startOfDay(for: now))
        let starts = Set([thisWeek] + onDay.keys.map(weekStart) + ranges.flatMap(weekStarts)).sorted()
        return starts.map { start in
            let end = adding(days: 7, to: start)
            return UpcomingWeek(
                start: start,
                title: weekTitle(start, thisWeek: thisWeek),
                days: (0..<7).map { day(adding(days: $0, to: start), items: onDay) },
                allWeek: ranges.filter { $0.first < end && $0.last >= start }.map(\.item)
            )
        }
    }

    private func day(_ date: Date, items: [Date: [Placed]]) -> UpcomingWeek.Day {
        let today = calendar.startOfDay(for: now)
        return UpcomingWeek.Day(
            date: date,
            weekday: format("EEE", date),
            number: calendar.component(.day, from: date),
            isToday: date == today,
            isPast: date < today,
            items: (items[date] ?? []).map(\.item)
        )
    }

    private func weekTitle(_ start: Date, thisWeek: Date) -> String {
        if start == thisWeek { return String(localized: "This week") }
        if start == adding(days: 7, to: thisWeek) { return String(localized: "Next week") }
        return range(start, adding(days: 6, to: start), weekdays: false)
    }

    /// Under its day in the calendar, the day is said already: the time when it has one ("21:00",
    /// "earliest 14:30"), else as the list says it.
    func whenOnItsDay(_ item: UpcomingItem) -> String {
        guard item.timed, let at = item.at, placed(item)?.spansDays == false else { return when(item) }
        return earliest(item, format("HH:mm", Date(timeIntervalSince1970: at)))
    }
}

/// The two views of Upcoming, side by side on its header: the one shown in the accent.
struct UpcomingShownAsToggle: View {
    @Binding var shownAs: UpcomingShownAs

    var body: some View {
        HStack(spacing: 2) {
            ForEach(UpcomingShownAs.allCases) { choice in
                let selected = choice == shownAs
                Button { shownAs = choice } label: {
                    Image(systemName: choice.systemImage)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(selected ? Palette.accent : Palette.secondaryText)
                        .frame(width: 44, height: 36)
                        .background(selected ? Palette.raised : Color.clear, in: Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(choice.label)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Palette.tile, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.outline, lineWidth: 1))
    }
}

/// One thing drawn small on a week (a dot on the strip, a block on the small tile), in its service's
/// colour, the one its row's dot has: filled when it comes, an outline when it goes.
struct UpcomingItemShape<S: InsettableShape>: View {
    let item: UpcomingItem
    let shape: S

    var body: some View {
        if item.isComing {
            shape.fill(item.serviceColor)
        } else {
            shape.strokeBorder(item.serviceColor, lineWidth: 1.5)
        }
    }
}

/// A week at a glance, Monday to Sunday: each day's number (today on the accent, the past greyed),
/// a dot per thing that day, three at most: a day's column has no room for more, and its rows list
/// them all (each in its service's colour, filled for what comes, an outline for what goes),
/// and a line under the week when something goes over the whole of it. Only drawn: the days are
/// read where their rows are.
struct UpcomingWeekStrip: View {
    /// The most dots a day's column has room for.
    static let dotsPerDay = 3

    let week: UpcomingWeek

    var body: some View {
        VStack(spacing: 6) {
            HStack(spacing: 0) {
                ForEach(week.days) { day in
                    VStack(spacing: 4) {
                        Text(day.weekday.uppercased())
                            .font(QuaiFont.tag)
                            .foregroundStyle(Palette.tertiaryText)
                        Text("\(day.number)")
                            // Proportional digits: a tabular "1" sits to the right of its cell, and
                            // "16" then reads off-centre on today's disc. Each number has its own frame.
                            .font(day.isToday ? QuaiFont.bodyEmphasized : QuaiFont.body)
                            .foregroundStyle(ink(day))
                            .frame(width: 32, height: 32)
                            .background(day.isToday ? Palette.accent : Color.clear, in: Circle())
                        HStack(spacing: 3) {
                            ForEach(day.items.prefix(Self.dotsPerDay)) { item in
                                UpcomingItemShape(item: item, shape: Circle()).frame(width: 6, height: 6)
                            }
                        }
                        .frame(height: 6)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            Capsule()
                .fill(week.goesAllWeek ? Palette.toFix : Color.clear)
                .frame(height: 3)
        }
        .largestTextSizeInFixedRoom()
        .accessibilityHidden(true)
    }

    private func ink(_ day: UpcomingWeek.Day) -> Color {
        if day.isToday { return Palette.onAccent }
        return day.isPast ? Palette.tertiaryText : Palette.primaryText
    }
}

/// Upcoming as a calendar: one week at a time, its strip and what it adds up to, what takes the
/// whole week, then each day from today with its rows; under them, what has no date.
struct UpcomingCalendar<Row: View>: View {
    let schedule: UpcomingSchedule
    /// What the screen shows, its filter applied.
    let items: [UpcomingItem]
    /// The week shown, among those with something: 0 is this week.
    @Binding var week: Int
    /// A row of the screen, given what it says of its date.
    @ViewBuilder var row: (UpcomingItem, String) -> Row

    var body: some View {
        let weeks = schedule.weeks(items)
        // A filter can leave fewer weeks than the one it was on.
        let index = min(max(week, 0), weeks.count - 1)
        if weeks.indices.contains(index) {
            let shown = weeks[index]
            header(shown, index: index, last: weeks.count - 1)
            if !shown.allWeek.isEmpty {
                GroupedSection(header: String(localized: "All week")) {
                    ForEach(shown.allWeek) { row($0, schedule.when($0)) }
                }
            }
            ForEach(shown.days.filter { !$0.isPast }) { day($0) }
        }
        let undated = items.filter { $0.at == nil }
        if !undated.isEmpty {
            GroupedSection(header: schedule.title(.byRatio)) {
                ForEach(undated) { row($0, schedule.when($0)) }
            }
        }
    }

    private func header(_ shown: UpcomingWeek, index: Int, last: Int) -> some View {
        VStack(spacing: 8) {
            HStack(spacing: 0) {
                step("chevron.left", label: String(localized: "Previous week"), to: index - 1, enabled: index > 0)
                VStack(spacing: 2) {
                    Text(shown.title)
                        .font(QuaiFont.headline)
                        .foregroundStyle(Palette.primaryText)
                    HStack(spacing: 4) {
                        Text(shown.summary)
                            .foregroundStyle(Palette.secondaryText)
                        if let freedText = shown.freedText {
                            Text("· \(freedText)")
                                .fontWeight(.semibold)
                                .foregroundStyle(Palette.ok)
                                .accessibilityLabel("frees \(Format.bytes(shown.freesBytes))")
                        }
                    }
                    .font(QuaiFont.caption.monospacedDigit())
                    .lineLimit(1)
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                step("chevron.right", label: String(localized: "Next week"), to: index + 1, enabled: index < last)
            }
            UpcomingWeekStrip(week: shown)
        }
        .padding(.horizontal, 10)
        .padding(.top, 8)
        .padding(.bottom, 12)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
    }

    private func step(_ systemImage: String, label: String, to index: Int, enabled: Bool) -> some View {
        Button { week = index } label: {
            Image(systemName: systemImage)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(enabled ? Palette.primaryText : Palette.tertiaryText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(label)
    }

    /// One day: its weekday and number on the left (today in the accent), its rows beside them.
    private func day(_ day: UpcomingWeek.Day) -> some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(spacing: 0) {
                Text(day.weekday.uppercased())
                    .font(QuaiFont.tag)
                    .foregroundStyle(day.isToday ? Palette.accent : Palette.tertiaryText)
                Text("\(day.number)")
                    .font(.system(.title2, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(dayInk(day))
            }
            .frame(width: 40)
            .largestTextSizeInFixedRoom()
            .padding(.top, 10)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(day.isToday ? String(localized: "Today") : schedule.format(String(localized: "EEEE MMMM d"), day.date))
            .accessibilityAddTraits(.isHeader)
            if day.items.isEmpty {
                Text("Nothing planned")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.tertiaryText)
                    .padding(.horizontal, 14)
                    .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                    .overlay(
                        RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous)
                            .strokeBorder(Palette.outline, style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                    )
            } else {
                GroupedSection {
                    ForEach(day.items) { row($0, schedule.whenOnItsDay($0)) }
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func dayInk(_ day: UpcomingWeek.Day) -> Color {
        if day.isToday { return Palette.accent }
        return day.items.isEmpty ? Palette.tertiaryText : Palette.primaryText
    }
}
