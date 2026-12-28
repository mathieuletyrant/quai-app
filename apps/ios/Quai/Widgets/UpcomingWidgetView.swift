import SwiftUI
import WidgetKit

/// What the Upcoming Widget shows of what the home planned, at the time it is drawn.
struct UpcomingOnWidget {
    let items: [UpcomingItem]
    let schedule: UpcomingSchedule

    /// `readAt`: when the home answered. A reading of another day still lists what has happened since: those days
    /// are left out.
    init(_ upcoming: Components.Schemas.Upcoming, now: Date, readAt: Date) {
        schedule = UpcomingSchedule(now: now, timeZone: upcoming.timeZone)
        let today = schedule.calendar.startOfDay(for: now)
        let stale = readAt < today
        items = upcoming.items.filter { item in
            guard stale, let last = item.until ?? item.at else { return true }
            return last >= today.timeIntervalSince1970
        }
    }

    /// The Lock Screen's: the first release still to come. One of today whose time has passed is out.
    var next: UpcomingItem? {
        let ahead = items.filter { $0.isComing && !($0.timed && ($0.at ?? 0) < schedule.now.timeIntervalSince1970) }
        return schedule.soonest(ahead, count: 1).first
    }

    /// Alone on its line: "Today", "21:00", "Thu Nov 26".
    func whenAlone(_ item: UpcomingItem) -> String {
        schedule.period(item) == .today && !item.timed ? schedule.title(.today) : schedule.when(item)
    }

    /// In the Lock Screen's circle: "21:00", else the day, "Thu 26".
    func whenShort(_ item: UpcomingItem) -> String {
        guard let at = item.at else { return "–" }
        if schedule.period(item) == .today, item.timed { return schedule.when(item) }
        return schedule.format("EEE d", Date(timeIntervalSince1970: at))
    }
}

/// What comes and goes, soonest first (GLOSSARY: Widget).
struct UpcomingWidgetView: View {
    let content: WidgetContent<Components.Schemas.Upcoming>
    let family: WidgetFamily
    var posters: [String: UIImage] = [:]
    /// When the home answered.
    var readAt = Date.now
    @Environment(\.widgetDate) private var now

    private static let look = WidgetLook(title: String(localized: "Upcoming"), systemImage: "calendar", color: Palette.releases)

    var body: some View {
        WidgetAnswer(content: content, family: family, look: Self.look) { upcoming, offlineSince in
            read(UpcomingOnWidget(upcoming, now: now, readAt: readAt), offlineSince: offlineSince)
        }
    }

    @ViewBuilder private func read(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        switch family {
        case .accessoryCircular, .accessoryRectangular:
            if let next = shown.next {
                // The one title a Widget shows on the Lock Screen: iOS hides it where it hides what is private.
                lock(next, shown: shown, offlineSince: offlineSince).privacySensitive()
            } else {
                nothing(offlineSince: offlineSince)
            }
        case .systemSmall: small(shown, offlineSince: offlineSince)
        default:
            if shown.items.isEmpty { nothing(offlineSince: offlineSince) } else { rows(shown, offlineSince: offlineSince) }
        }
    }

    private func nothing(offlineSince: Date?) -> some View {
        WidgetNothing(family: family, look: Self.look, line: String(localized: "Nothing planned"), offlineSince: offlineSince)
    }

    private func small(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        let counts = shown.schedule.thisWeek(shown.items)
        return VStack(alignment: .leading, spacing: 0) {
            WidgetHeader(look: Self.look, detail: String(localized: "This week"), offlineSince: offlineSince, stacked: true)
            Spacer(minLength: 8)
            HStack(spacing: 8) {
                WidgetFigure(count: counts.coming, caption: UpcomingSchedule.comingWord(counts.coming), color: Palette.releases)
                WidgetFigure(count: counts.going, caption: UpcomingSchedule.goingWord(counts.going), color: Palette.toFix)
            }
        }
        .widgetLabel(String(localized: "Upcoming, this week: \(counts.coming) coming, \(counts.going) going"), offlineSince: offlineSince)
    }

    private func rows(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        let large = family == .systemLarge
        let going = shown.schedule.thisWeek(shown.items).going
        return VStack(alignment: .leading, spacing: 9) {
            WidgetHeader(look: Self.look, offlineSince: offlineSince) {
                if !large, going > 0 { goingLabel(String(localized: "\(going) going")) }
            }
            WidgetRows(items: shown.schedule.soonest(shown.items, count: WidgetRowCount.of(family))) { item, height in
                row(item, shown: shown, height: height)
            }
            if large, let line = shown.schedule.goingThisWeek(shown.items) {
                Spacer(minLength: 0)
                goingLabel(line)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func goingLabel(_ text: String) -> some View {
        Label(text, systemImage: "trash")
            .font(TileFont.captionEmphasized)
            .foregroundStyle(Palette.toFix)
            .labelStyle(.titleAndIcon)
            .lineLimit(1)
    }

    private func row(_ item: UpcomingItem, shown: UpcomingOnWidget, height: CGFloat) -> some View {
        HStack(spacing: 10) {
            WidgetPoster(image: item.posterUrl.flatMap { posters[$0] }, symbol: item.symbol, height: height)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Text(item.title)
                    // Never cut: a long series keeps which episode it is.
                    if let episode = item.episode { Text("· \(episode)").fixedSize() }
                }
                .font(TileFont.nameEmphasized)
                .foregroundStyle(TileInk.text)
                ServiceLine(services: [item.service.rawValue], detail: Text(shown.schedule.when(item)).monospacedDigit())
            }
            .lineLimit(1)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        // Seen from a locked iPhone too (Today View, StandBy).
        .privacySensitive()
    }

    @ViewBuilder private func lock(_ next: UpcomingItem, shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        let when = shown.whenAlone(next)
        if family == .accessoryCircular {
            LockCircle(systemImage: Self.look.systemImage, value: shown.whenShort(next), offlineSince: offlineSince)
                .widgetLabel("\(next.headline), \(when)", offlineSince: offlineSince)
        } else {
            // Offline takes the first line: the day goes down beside the episode.
            let under = [next.episode, offlineSince == nil ? nil : when].compactMap(\.self).joined(separator: " · ")
            LockRectangle(title: when, systemImage: Self.look.systemImage, offlineSince: offlineSince) {
                Text(next.title).font(.headline)
                if !under.isEmpty { Text(under).font(.footnote) }
            }
        }
    }
}
