import SwiftUI

extension SeerrList: Identifiable {}

/// A Seerr list's titles after its first ones (GLOSSARY: Seerr list), read a page at a time as its
/// screen reaches its foot, until the list ends.
struct SeerrListPages: Equatable {
    /// The titles of the pages read, in Seerr's order.
    private(set) var titles: [SearchResult] = []
    /// The page read next: the first one came with the list.
    private(set) var next = 2
    /// No page follows the last one read, or it couldn't be read.
    private(set) var ended = false

    /// Whether a page is left to read, for a list that says it has more than its first titles.
    func hasMore(after list: SeerrList?) -> Bool { list?.more == true && !ended }

    /// With a page read: its titles after the others, and whether one follows.
    mutating func took(_ page: Components.Schemas.SeerrListPage) {
        titles += page.titles
        next += 1
        ended = !page.more
    }

    /// The page couldn't be read: the list ends where it is.
    mutating func end() { ended = true }

    /// Every title listed, the first ones then the pages': each once, as TMDB may list one on two pages.
    func all(after first: [SearchResult]) -> [SearchResult] {
        var seen: Set<String> = []
        return (first + titles).filter { seen.insert($0.id).inserted }
    }
}

/// A Seerr list (GLOSSARY: Seerr list), opened from its Home tile or its row of the Search tab:
/// every title it lists with where it stands, the movies or the series alone when it has both, and
/// more of them as its foot is reached. A title opens its page.
struct SeerrListView: View {
    @Environment(Connection.self) private var connection
    let id: String
    /// Its name when it was opened: kept if Seerr drops the list meanwhile.
    let name: String
    @State private var kind = KindFilter.all
    @State private var requests = TitleRequests()
    @State private var pages = SeerrListPages()
    /// The foot of the list is on screen: its next page is read.
    @State private var footShown = false

    private var list: SeerrList? { connection.seerrList(id) }
    private var titles: [SearchResult] { pages.all(after: list?.titles ?? []) }
    private var bothKinds: Bool { KindFilter.offered(for: titles) }

    /// What reads the next page: the page it is, once the foot is on screen.
    private struct Reading: Equatable {
        let page: Int
        let footShown: Bool
    }

    var body: some View {
        Screen {
            ScreenHeader(title: list?.name ?? name)
        } content: {
            if bothKinds {
                KindPicker(selection: $kind)
            }
            LazyVGrid(columns: TitleColumns.posters, spacing: 14) {
                ForEach(bothKinds ? kind.apply(titles) : titles) { title in
                    Button { requests.open(title, in: connection) } label: {
                        TitleCard(title: title, state: requests.state(of: title))
                    }
                    .buttonStyle(.plain)
                }
            }
            if pages.hasMore(after: list) {
                ScreenLoading()
                    .onScrollVisibilityChange { footShown = $0 }
                    .task(id: Reading(page: pages.next, footShown: footShown)) { await readNext() }
            }
        }
        .refreshable {
            await connection.loadSeerrLists(now: true)
            pages = SeerrListPages()
        }
        .task {
            // A title requested stands as requested at once, here and on the Home.
            requests.requested = { _ in await connection.loadSeerrLists() }
            if connection.seerrLists == nil { await connection.loadSeerrLists() }
            // To open a title that's already there on its library page.
            if connection.library == nil { await connection.loadLibrary() }
        }
        .titleRequests(requests)
    }

    private func readNext() async {
        guard footShown else { return }
        do {
            let page = try await connection.seerrListPage(of: id, page: pages.next)
            guard !Task.isCancelled else { return }
            pages.took(page)
        } catch {
            // Seerr's own lists say nothing when it is silent: the list ends where it is.
            if !Task.isCancelled { pages.end() }
        }
    }
}

/// A Seerr list on the Search tab, before a search: its name, which opens the list, over its first
/// titles as posters that scroll sideways, each with where it stands. A poster opens its title.
struct SeerrListRow: View {
    let list: SeerrList
    /// Where a title stands now: an add or a request just made counts.
    let state: (SearchResult) -> TitleState
    let open: (SearchResult) -> Void

    /// A poster's width: three and a part of the fourth on an iPhone, so the row shows it scrolls.
    static let posterWidth: CGFloat = 108

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            NavigationLink {
                SeerrListView(id: list.id, name: list.name)
            } label: {
                HStack(spacing: 6) {
                    Text(list.name)
                        .font(QuaiFont.headline)
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(1)
                    Image(systemName: "chevron.right")
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 10) {
                    ForEach(list.titles) { title in
                        Button { open(title) } label: {
                            TitleCard(title: title, state: state(title))
                                .frame(width: Self.posterWidth)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
            .scrollIndicators(.hidden)
            // Edge to edge: the posters leave by the page's edge, not the gutter's.
            .padding(.horizontal, -Metrics.gutter)
        }
    }
}
