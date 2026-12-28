import SwiftUI
import WidgetKit

/// What the Upcoming Widget shows of what the home planned, at the time it is drawn.
struct UpcomingOnWidget {
    let items: [UpcomingItem]
    let schedule: UpcomingSchedule

    /// The most rows a Widget shows.
    static let rows = 5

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
    var now = Date.now
    /// When the home answered; offline, the content says it.
    var readAt = Date.now

    private static let title = String(localized: "Upcoming")
    private static let symbol = "calendar"

    var body: some View {
        switch content {
        case .notPaired, .silent:
            WidgetNoAnswer(family: family, title: Self.title, systemImage: Self.symbol, color: Palette.releases, paired: content != .notPaired)
        case let .read(upcoming, offlineSince):
            read(UpcomingOnWidget(upcoming, now: now, readAt: offlineSince ?? readAt), offlineSince: offlineSince)
        }
    }

    @ViewBuilder private func read(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        switch family {
        case .accessoryCircular: circle(shown, offlineSince: offlineSince)
        case .accessoryRectangular: rectangle(shown, offlineSince: offlineSince)
        case .systemSmall: small(shown, offlineSince: offlineSince)
        default: rows(shown, offlineSince: offlineSince)
        }
    }

    private func small(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        let counts = shown.schedule.thisWeek(shown.items)
        return VStack(alignment: .leading, spacing: 0) {
            WidgetHeader(
                title: Self.title, systemImage: Self.symbol, color: Palette.releases,
                detail: String(localized: "This week"), offlineSince: offlineSince, stacked: true
            )
            Spacer(minLength: 8)
            HStack(spacing: 8) {
                WidgetFigure(count: counts.coming, caption: String(localized: "coming"), color: Palette.releases)
                WidgetFigure(
                    count: counts.going,
                    caption: counts.going == 1 ? String(localized: "going.one", defaultValue: "going") : String(localized: "going"),
                    color: Palette.toFix
                )
            }
        }
        .widgetLabel(String(localized: "Upcoming, this week: \(counts.coming) coming, \(counts.going) going"), offlineSince: offlineSince)
    }

    @ViewBuilder private func rows(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        let large = family == .systemLarge
        let items = shown.schedule.soonest(shown.items, count: large ? UpcomingOnWidget.rows : 2)
        let going = shown.schedule.thisWeek(shown.items).going
        if items.isEmpty {
            WidgetLine(text: String(localized: "Nothing planned")) {
                WidgetHeader(title: Self.title, systemImage: Self.symbol, color: Palette.releases, offlineSince: offlineSince)
            }
        } else {
            VStack(alignment: .leading, spacing: 9) {
                WidgetHeader(title: Self.title, systemImage: Self.symbol, color: Palette.releases, offlineSince: offlineSince) {
                    if !large, going > 0 { goingLabel(String(localized: "\(going) going")) }
                }
                WidgetRows(items: items) { item, height in row(item, shown: shown, height: height) }
                if large, let line = shown.schedule.goingThisWeek(shown.items) {
                    Spacer(minLength: 0)
                    goingLabel(line)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
        }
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

    @ViewBuilder private func circle(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        if let next = shown.next {
            LockCircle(systemImage: Self.symbol, value: shown.whenShort(next), offlineSince: offlineSince)
                .widgetLabel("\(next.headline), \(shown.whenAlone(next))", offlineSince: offlineSince)
                .privacySensitive()
        } else {
            LockCircle(systemImage: Self.symbol, value: "–", offlineSince: offlineSince)
                .widgetLabel(String(localized: "Nothing planned"), offlineSince: offlineSince)
        }
    }

    @ViewBuilder private func rectangle(_ shown: UpcomingOnWidget, offlineSince: Date?) -> some View {
        if let next = shown.next {
            // Offline takes the first line: the day goes down beside the episode.
            let when = shown.whenAlone(next)
            let under = [next.episode, offlineSince == nil ? nil : when].compactMap(\.self).joined(separator: " · ")
            LockRectangle(title: when, systemImage: Self.symbol, offlineSince: offlineSince) {
                Text(next.title).font(.headline)
                if !under.isEmpty { Text(under).font(.footnote) }
            }
            // The one title a Widget shows on the Lock Screen: iOS hides it where it hides what is private.
            .privacySensitive()
        } else {
            LockRectangle(title: Self.title, systemImage: Self.symbol, offlineSince: offlineSince) { Text("Nothing planned") }
        }
    }
}
