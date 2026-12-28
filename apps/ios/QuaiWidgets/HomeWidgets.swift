import SwiftUI
import WidgetKit

// The four Widgets that read the home (GLOSSARY: Widget). Their views and what they read are in Quai/Widgets, in the
// app too for its tests; this is how iOS runs them.

struct UpcomingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetKind.upcoming, provider: HomeWidgetProvider<Components.Schemas.Upcoming>()) { entry in
            HomeWidgetFrame(opens: .upcoming, content: entry.content) { family in
                UpcomingWidgetView(content: entry.content, family: family, posters: entry.posters, now: entry.date)
            }
        }
        .configurationDisplayName("Upcoming")
        .description("What comes and what goes next.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular])
    }
}

struct RequestsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetKind.requests, provider: HomeWidgetProvider<Components.Schemas.MediaRequests>()) { entry in
            HomeWidgetFrame(opens: .requests, content: entry.content) { family in
                RequestsWidgetView(content: entry.content, family: family, posters: entry.posters)
            }
        }
        .configurationDisplayName("Requests")
        .description("The requests waiting for your approval.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular])
    }
}

struct StorageWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetKind.storage, provider: HomeWidgetProvider<Components.Schemas.Storage>()) { entry in
            HomeWidgetFrame(opens: .storage, content: entry.content) { family in
                StorageWidgetView(content: entry.content, family: family)
            }
        }
        .configurationDisplayName("Storage")
        .description("The free space on your fullest media disk.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular])
    }
}

struct CountsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetKind.counts, provider: HomeWidgetProvider<WidgetCounts>()) { entry in
            HomeWidgetFrame(opens: entry.opens, content: entry.content) { family in
                CountsWidgetView(content: entry.content, family: family)
            }
        }
        .configurationDisplayName("What needs you")
        .description("To fix, requests and alerts.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

/// Around each view: its family, its background, and the screen a tap opens (none while there is no home: the app).
private struct HomeWidgetFrame<Answer, Content: View>: View {
    let opens: NotifiedScreen?
    let content: WidgetContent<Answer>
    @ViewBuilder var view: (WidgetFamily) -> Content
    @Environment(\.widgetFamily) private var family

    private var url: URL? {
        if case .notPaired = content { return nil }
        return opens.map { WidgetLink($0).url }
    }

    init(opens: NotifiedScreen?, content: WidgetContent<Answer>, @ViewBuilder view: @escaping (WidgetFamily) -> Content) {
        self.opens = opens
        self.content = content
        self.view = view
    }

    var body: some View {
        view(family)
            .largestTextSizeInFixedRoom()
            .widgetURL(url)
            .widgetSurface()
    }
}

struct HomeWidgetEntry<Answer: HomeWidgetAnswer>: TimelineEntry {
    let date: Date
    let content: WidgetContent<Answer>
    var posters: [String: UIImage] = [:]
}

extension HomeWidgetEntry where Answer == WidgetCounts {
    /// One tap for the whole Widget where it has no button per count: the first count's screen.
    var opens: NotifiedScreen? {
        guard case let .read(counts, _) = content else { return nil }
        return counts.shown.first?.screen
    }
}

/// Reads the home when iOS asks, about every half hour, and when the app is left or a button was tapped.
struct HomeWidgetProvider<Answer: HomeWidgetAnswer>: TimelineProvider {
    private static var pace: TimeInterval { 30 * 60 }

    func placeholder(in _: Context) -> HomeWidgetEntry<Answer> {
        HomeWidgetEntry(date: .now, content: .read(.sample(.now), offlineSince: nil))
    }

    func getSnapshot(in context: Context, completion: @escaping @Sendable (HomeWidgetEntry<Answer>) -> Void) {
        let isPreview = context.isPreview
        Task {
            let entry = await Self.entry()
            // iOS's gallery shows what the Widget is, not that there is nothing to show.
            if isPreview, entry.content.answer == nil {
                completion(HomeWidgetEntry(date: .now, content: .read(.sample(.now), offlineSince: nil)))
            } else {
                completion(entry)
            }
        }
    }

    func getTimeline(in _: Context, completion: @escaping @Sendable (WidgetKit.Timeline<HomeWidgetEntry<Answer>>) -> Void) {
        Task {
            let entry = await Self.entry()
            let next = entry.date.addingTimeInterval(Self.pace)
            var entries = [entry]
            // Its day ends before it's read again: drawn again then, from the same answer.
            if let turn = entry.content.answer?.nextTurn(after: entry.date), turn < next {
                entries.append(HomeWidgetEntry(date: turn, content: entry.content, posters: entry.posters))
            }
            completion(WidgetKit.Timeline(entries: entries, policy: .after(next)))
        }
    }

    private static func entry() async -> HomeWidgetEntry<Answer> {
        let content = await Answer.read()
        let posters = await WidgetPosters.images(content.answer?.posters ?? [])
        return HomeWidgetEntry(date: .now, content: content, posters: posters)
    }
}

/// The rows' posters: kept in the extension's container, apart from the app's, so they stay when the home is offline.
enum WidgetPosters {
    private static let store = ImageStore(disk: PosterDisk(
        directory: .applicationSupportDirectory.appending(path: "WidgetPosters", directoryHint: .isDirectory), limit: 5 << 20
    ))
    /// The most a Widget shows.
    private static let most = 5

    /// Those that load within 5 seconds; the rows of the others show their symbol.
    static func images(_ addresses: [String]) async -> [String: UIImage] {
        await withTaskGroup(of: (String, UIImage?).self) { group in
            for address in Set(addresses.prefix(most)) {
                guard let url = PosterSize.small.url(address) else { continue }
                group.addTask {
                    await (address, try? WidgetReader.answer(within: .seconds(5)) { try await store.image(for: url) })
                }
            }
            return await group.reduce(into: [:]) { $0[$1.0] = $1.1 }
        }
    }
}
