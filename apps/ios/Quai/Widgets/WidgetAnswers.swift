import Foundation

/// The four Widgets that read the home (GLOSSARY: Widget): what each asks, and its last answer's file.
protocol HomeWidgetAnswer: Codable, Equatable, Sendable {
    static var name: String { get }
    static func ask(_ client: Client) async throws -> Self
    /// The posters its rows show, by the address the home gives, from `now` to its next turn.
    func posters(readAt: Date, now: Date) -> [String]
    /// When what it shows changes by itself, the home's next day, to draw it again then.
    func nextTurn(after date: Date) -> Date?
    /// What iOS's widget gallery shows on an iPhone that isn't paired.
    static func sample(_ now: Date) -> Self
}

extension HomeWidgetAnswer {
    func posters(readAt _: Date, now _: Date) -> [String] { [] }
    func nextTurn(after _: Date) -> Date? { nil }

    static func read() async -> WidgetContent<Self> {
        // Restarted and not unlocked yet, the iPhone can't say whether it is paired.
        if ServerSession.isLocked { return .silent }
        return await WidgetReader.read(name, session: .stored()) { try await ask($0.connect().client) }
    }
}

extension Components.Schemas.Upcoming: HomeWidgetAnswer {
    static let name = "upcoming"

    static func ask(_ client: Client) async throws -> Self {
        try await client.getUpcoming(query: .init(unavailable: .since)).ok.body.json
    }

    /// Of the soonest, the order its rows are in: today's, and those that move up once the day has turned.
    func posters(readAt: Date, now: Date) -> [String] {
        [now, nextTurn(after: now)].compactMap(\.self).flatMap { date in
            let shown = UpcomingOnWidget(self, now: date, readAt: readAt)
            return shown.schedule.soonest(shown.items, count: WidgetRowCount.most).compactMap(\.posterUrl)
        }
    }

    func nextTurn(after date: Date) -> Date? {
        let calendar = UpcomingSchedule(now: date, timeZone: timeZone).calendar
        return calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: date))
    }

    static func sample(_ now: Date) -> Self {
        func item(_ title: String, _ episode: String?, days: Double, kind: Components.Schemas.UpcomingKind = .releaseDay) -> UpcomingItem {
            .init(
                id: title, kind: kind, service: kind == .plannedDeletion ? .reclaimerr : episode == nil ? .radarr : .sonarr,
                title: title, episode: episode, at: now.addingTimeInterval(days * 86_400).timeIntervalSince1970, timed: false, earliest: false
            )
        }
        return .init(
            timeZone: TimeZone.current.identifier,
            items: [
                item("Severance", "S03E01", days: 0), item("Dune: Part Three", nil, days: 1), item("The Last of Us", "S03E02", days: 2),
                item("Silo", "S04E01", days: 4), item("Metropolis", nil, days: 5, kind: .plannedDeletion),
            ],
            unavailable: [], homeOutdated: false
        )
    }
}

extension Components.Schemas.MediaRequests: HomeWidgetAnswer {
    static let name = "requests"

    static func ask(_ client: Client) async throws -> Self {
        try await client.listRequests(query: .init(unavailable: .since)).ok.body.json
    }

    /// Of the ones waiting longest, first in the home's answer.
    func posters(readAt _: Date, now _: Date) -> [String] { items.prefix(WidgetRowCount.most).compactMap(\.posterUrl) }

    static func sample(_: Date) -> Self {
        func request(_ id: Int, _ title: String, _ requester: String, _ kind: Components.Schemas.TitleKind) -> MediaRequest {
            .init(id: id, kind: kind, title: title, requester: requester, seasons: kind == .series ? [1] : [], is4k: false)
        }
        return .init(
            items: [
                request(1, "Dune: Part Three", "Julie", .movie), request(2, "Andor", "Sam", .series), request(3, "Metropolis", "Julie", .movie),
                request(4, "Arcane", "Sam", .series), request(5, "Flow", "Sam", .movie),
            ],
            status: .ok
        )
    }
}

extension Components.Schemas.Storage: HomeWidgetAnswer {
    static let name = "storage"

    static func ask(_ client: Client) async throws -> Self {
        let storage = try await client.getStorage(query: .init(period: ._7d, marks: .withFreeUpSpace)).ok.body.json
        // The Widget shows the disks' space alone: a week of readings and marks isn't worth keeping.
        return .init(
            period: storage.period,
            disks: storage.disks.map { disk in
                var bare = disk
                bare.readings = []
                bare.marks = []
                return bare
            },
            unavailable: storage.unavailable
        )
    }

    static func sample(_: Date) -> Self {
        let disk = Components.Schemas.StorageDisk(
            id: "sample", name: "Media", holds: [.movies, .shows], freeBytes: 793e9, totalBytes: 4e12, low: false, readings: [], marks: [], allMarks: 0
        )
        return .init(period: ._7d, disks: [disk], unavailable: [])
    }
}

/// What the Home counts Widget reads: how many of each.
struct WidgetCounts: HomeWidgetAnswer {
    var fixes: Int
    var requests: Int
    var alerts: Int

    static let name = "counts"

    var shown: [HomeCount] { HomeCount.of(fixes: fixes, requests: requests, alerts: alerts) }

    static func ask(_ client: Client) async throws -> Self {
        // `seen: .no`: nobody reads the list here, so a new fix is still notified to this iPhone.
        async let fixes = client.listFixes(query: .init(unavailable: .since, library: .id, seen: .no)).ok.body.json.items.count
        async let requests = client.listRequests(query: .init(unavailable: .since)).ok.body.json.items.count
        async let alerts = client.listAlerts().ok.body.json.items.count
        return try await Self(fixes: fixes, requests: requests, alerts: alerts)
    }

    static func sample(_: Date) -> Self { Self(fixes: 2, requests: 5, alerts: 1) }
}

/// The Widgets that read the home, as iOS names them: never changed, or those placed are lost.
enum HomeWidgetKind {
    static let upcoming = "com.mathieuletyrant.quai.upcoming"
    static let requests = "com.mathieuletyrant.quai.requests"
    static let storage = "com.mathieuletyrant.quai.storage"
    static let counts = "com.mathieuletyrant.quai.counts"
}
