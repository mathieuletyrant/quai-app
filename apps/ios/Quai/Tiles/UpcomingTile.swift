import SwiftUI

/// The Home's Upcoming tile: large, the three soonest rows, whatever their day, and what goes this
/// week; small, how many come and how many go this week. Hidden when nothing is planned.
struct UpcomingTile: View {
    let upcoming: Components.Schemas.Upcoming
    var small = false

    private var schedule: UpcomingSchedule { UpcomingSchedule(timeZone: upcoming.timeZone) }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    /// The week counted: what comes in the releases' blue, what goes in the To fix orange; a side
    /// with none in grey.
    private var smallBody: some View {
        let week = schedule.thisWeek(upcoming.items)
        return SquareTile {
            // Under the title, not beside it: half the Home's width has no room for both on a line.
            TileHeader(title: "Upcoming", systemImage: "calendar", color: Palette.releases, detail: "This week", stacked: true)
            Spacer(minLength: 8)
            HStack(alignment: .top, spacing: 20) {
                TileFigure(count: week.coming, color: week.coming == 0 ? TileInk.faint : Palette.releases, caption: "coming")
                TileFigure(count: week.going, color: week.going == 0 ? TileInk.faint : Palette.toFix, caption: "going")
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens what's coming and going")
    }

    private var largeBody: some View {
        // One schedule for the rows, not one each.
        let schedule = schedule
        return Tile {
            TileHeader(title: "Upcoming", systemImage: "calendar", color: Palette.releases, opens: true)
            VStack(alignment: .leading, spacing: 10) {
                ForEach(schedule.soonest(upcoming.items, count: 3)) { item in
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
