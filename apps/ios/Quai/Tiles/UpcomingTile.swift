import SwiftUI

/// The Home's Upcoming tile, as a list or as a calendar (GLOSSARY: Upcoming's view). As a list:
/// large, the three soonest rows, whatever their day, and what goes this week; small, how many come
/// and how many go this week. As a calendar: large, this week's strip over the same rows and what
/// goes this week; small, this week's days as bars. Hidden when nothing is planned.
struct UpcomingTile: View {
    let upcoming: Components.Schemas.Upcoming
    var small = false
    var shownAs = UpcomingShownAs.list

    /// The large tile's rows, as many as a day's dots on the strip: each of today's dots has its row.
    static let rows = UpcomingWeekStrip.dotsPerDay

    private var schedule: UpcomingSchedule { UpcomingSchedule(timeZone: upcoming.timeZone) }

    var body: some View {
        switch (small, shownAs) {
        case (true, .list): smallBody
        case (true, .calendar): smallCalendar
        case (false, _): largeBody
        }
    }

    /// The week counted: what comes in the releases' blue, what goes in the To fix orange; a side
    /// with none in grey.
    private var smallBody: some View {
        let week = schedule.thisWeek(upcoming.items)
        return SquareTile {
            // Under the title, not beside it: half the Home's width has no room for both on a line.
            TileHeader(title: String(localized: "Upcoming"), systemImage: "calendar", color: Palette.releases, detail: String(localized: "This week"), stacked: true)
            Spacer(minLength: 8)
            HStack(alignment: .top, spacing: 20) {
                TileFigure(count: week.coming, color: week.coming == 0 ? TileInk.faint : Palette.releases, caption: UpcomingSchedule.comingWord(week.coming))
                TileFigure(count: week.going, color: week.going == 0 ? TileInk.faint : Palette.toFix, caption: UpcomingSchedule.goingWord(week.going))
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's coming and going")
    }

    /// This week day by day: a block per thing in its service's colour (filled for what comes, an
    /// outline for what goes), each day's letter under its bar, today's in the accent.
    private var smallCalendar: some View {
        let schedule = schedule
        let counts = schedule.thisWeek(upcoming.items)
        return SquareTile {
            TileHeader(title: String(localized: "Upcoming"), systemImage: "calendar", color: Palette.releases, detail: String(localized: "This week"), stacked: true)
            Spacer(minLength: 8)
            if let week = schedule.weeks(upcoming.items).first {
                HStack(alignment: .bottom, spacing: 4) {
                    ForEach(week.days) { day in
                        VStack(spacing: 2) {
                            ForEach(day.items.prefix(4)) { item in
                                UpcomingItemShape(item: item, shape: RoundedRectangle(cornerRadius: 3, style: .continuous)).frame(height: 9)
                            }
                            Capsule().fill(Palette.barTrack).frame(height: 3)
                            Text(day.weekday.prefix(1))
                                .font(TileFont.note)
                                .foregroundStyle(day.isToday ? Palette.accent : TileInk.faint)
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
                .padding(.bottom, 8)
            }
            TileCaption(text: [String(localized: "\(counts.coming) coming"), String(localized: "\(counts.going) going")].joined(separator: " · "))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Upcoming, this week: \(counts.coming) coming, \(counts.going) going")
        .accessibilityHint("Opens what's coming and going")
    }

    /// The soonest rows and what goes this week; as a calendar, this week's strip over them.
    private var largeBody: some View {
        // One schedule for the rows, not one each.
        let schedule = schedule
        return Tile {
            if shownAs == .calendar, let week = schedule.weeks(upcoming.items).first {
                TileHeader(title: String(localized: "Upcoming"), systemImage: "calendar", color: Palette.releases, detail: week.title, opens: true)
                UpcomingWeekStrip(week: week)
            } else {
                TileHeader(title: String(localized: "Upcoming"), systemImage: "calendar", color: Palette.releases, opens: true)
            }
            VStack(alignment: .leading, spacing: 10) {
                ForEach(schedule.soonest(upcoming.items, count: Self.rows)) { item in
                    UpcomingRow(item: item, when: schedule.when(item), compact: true)
                }
            }
            if let going = schedule.goingThisWeek(upcoming.items) {
                Label(going, systemImage: "trash")
                    .font(TileFont.captionEmphasized)
                    .foregroundStyle(Palette.toFix)
                    .labelStyle(.titleAndIcon)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's coming and going")
    }
}
