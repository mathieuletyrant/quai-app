import SwiftUI

extension SeerrList: Identifiable {}

/// A Seerr list's titles after its first ones (GLOSSARY: Seerr list), read a page at a time as its
/// screen reaches its foot, until the list ends. A genre's, a studio's or a network's, and any list's sorted or filtered,
/// come the same way, all of them.
struct SeerrListPages: Equatable {
    /// The titles of the pages read, in Seerr's order.
    private(set) var titles: [SearchResult] = []
    /// The first page read: a list's own first one came with it, none did with a genre, a studio or a network.
    private let first: Int
    /// Quai Home said Seerr didn't answer: none listed doesn't mean there is none.
    private(set) var unavailable = false
    /// The page read next.
    private(set) var next: Int
    /// No page follows the last one read.
    private(set) var ended = false

    init(from first: Int = 2) {
        self.first = first
        next = first
    }

    /// Whether a page is left to read, for a list that says it has more than its first titles; for one read from
    /// its first page, until a page says none follows.
    func hasMore(after list: SeerrList?) -> Bool { !ended && (first == 1 || list?.more == true) }

    /// Read from its first page, and no title in it: Seerr didn't answer, as no studio or network has none;
    /// a genre may, and a list that was filtered.
    var cameEmpty: Bool { first == 1 && ended && titles.isEmpty }

    /// With a page read: its titles after the others, and whether one follows.
    mutating func took(_ page: Components.Schemas.SeerrListPage) {
        titles += page.titles
        next += 1
        ended = !page.more
        unavailable = page.unavailable == true
    }

    /// Every title listed, the first ones then the pages': each once, as TMDB may list one on two pages.
    func all(after first: [SearchResult]) -> [SearchResult] {
        var seen: Set<String> = []
        return (first + titles).filter { seen.insert($0.id).inserted }
    }
}

/// A Seerr list (GLOSSARY: Seerr list), opened from its Home tile or its row of the Search tab, or a genre's, a studio's or a
/// network's titles, opened from there:
/// every title it lists with where it stands, the movies or the series alone when it has both, sorted and
/// filtered from its header, and more of them as its foot is reached. A title opens its page.
struct SeerrListView: View {
    @Environment(Connection.self) private var connection
    let id: String
    /// Its name when it was opened: kept if Seerr drops the list meanwhile.
    let name: String
    /// The first page to read: 1 for a genre, a studio or a network, whose titles don't come with the lists.
    let firstPage: Int
    @State private var query: SeerrListQuery
    /// The genres to filter by: none until Quai Home named them.
    @State private var genres: SeerrGenres?
    /// The kinds of the titles seen here, whatever is asked since: what the list can be narrowed to.
    @State private var kindsRead: Set<TitleKind> = []
    @State private var requests = TitleRequests()
    @State private var pages: SeerrListPages
    /// Why a genre's, a studio's or a network's first titles couldn't be read.
    @State private var failure: String?
    /// The foot of the list is on screen: its next page is read.
    @State private var footShown = false

    init(id: String, name: String, firstPage: Int = 2, query: SeerrListQuery = .init()) {
        self.id = id
        self.name = name
        self.firstPage = firstPage
        _query = State(initialValue: query)
        _pages = State(initialValue: SeerrListPages(from: query.asked.isNarrowed ? 1 : firstPage))
    }

    /// A genre's titles aren't filtered by genre, whose names aren't read.
    private var isGenre: Bool { SeerrListOrder.isGenre(id) }
    private var list: SeerrList? { connection.seerrList(id) }
    /// The titles read: the list's own first ones come before the pages', in Seerr's order alone.
    private var titles: [SearchResult] { pages.all(after: query.asked.isNarrowed ? [] : list?.titles ?? []) }
    private var shown: [SearchResult] {
        var query = query
        // Of one kind alone, no picker offers the other: a kind picked before keeps none out.
        if kinds.count < 2 { query.kind = .all }
        return query.apply(titles) { requests.state(of: $0) }
    }

    private var kinds: Set<TitleKind> { kindsRead.union((list?.titles ?? []).map(\.titleKind)) }
    private var offeredGenres: [SeerrGenre] { query.genres(of: genres, for: kinds) }
    /// Every page read, and none of its titles passes.
    private var nothingPasses: Bool { shown.isEmpty && !pages.hasMore(after: list) && query != SeerrListQuery() }

    /// What reads the next page: the page it is, and of which titles, once the foot is on screen.
    private struct Reading: Equatable {
        let asked: SeerrListQuery.Asked
        let page: Int
        let footShown: Bool
    }

    var body: some View {
        Screen {
            ScreenHeader(title: list?.name ?? name) {
                if connection.narrowsSeerrLists { menus }
            }
        } content: {
            if kinds.count > 1 {
                // Another kind lets go of a genre it doesn't have.
                KindPicker(selection: Binding(get: { query.kind }, set: { show(query.choosing($0, of: genres, for: kinds)) }))
            }
            if query.hasChips {
                activeFilters
            }
            LazyVGrid(columns: TitleColumns.posters, spacing: 14) {
                ForEach(shown) { title in
                    Button { requests.open(title, in: connection) } label: {
                        TitleCard(title: title, state: requests.state(of: title))
                    }
                    .buttonStyle(.plain)
                }
            }
            if let failure {
                MessageTile.failure(String(localized: "Can't read this page"), failure)
            } else if pages.unavailable || (pages.cameEmpty && !query.asked.isNarrowed && !isGenre) {
                MessageTile.failure(String(localized: "Seerr didn't answer"), String(localized: "Try again in a moment."))
            } else if isGenre, pages.cameEmpty, query == SeerrListQuery() {
                MessageTile(title: String(localized: "Nothing to show"), message: String(localized: "Seerr has no title of this genre."), systemImage: SeerrListTile.symbol, color: Palette.library)
            } else if nothingPasses {
                MessageTile(
                    title: query.isFiltered ? String(localized: "Nothing for these filters") : String(localized: "Nothing to sort"),
                    // By rating or by date, a title needs votes: a small list may have none with enough.
                    message: query.isFiltered ? String(localized: "No title passes these filters.") : String(localized: "No title has enough votes."),
                    systemImage: "line.3.horizontal.decrease",
                    color: Palette.library
                )
            } else if pages.hasMore(after: list) {
                ScreenLoading()
                    .onScrollVisibilityChange { footShown = $0 }
                    .task(id: Reading(asked: query.asked, page: pages.next, footShown: footShown)) { await readNext() }
            }
        }
        .refreshable {
            await connection.loadSeerrLists(now: true)
            readAgain()
            if !isGenre { genres = await connection.seerrGenres() ?? genres }
        }
        .task {
            // A title requested stands as requested at once, here and on the Home.
            requests.requested = { _ in await connection.loadSeerrLists() }
            if !connection.isRead(\.seerrLists) { await connection.loadSeerrLists() }
            // To open a title that's already there on its library page.
            if !connection.isRead(\.library) { await connection.loadLibrary() }
        }
        .task {
            if genres == nil, !isGenre { genres = await connection.seerrGenres() }
        }
        .titleRequests(requests)
    }

    /// The order and the filters, on the header as the Library's are.
    private var menus: some View {
        MenuCapsule {
            Menu {
                Picker("Sort by", selection: asking(\.asked.order)) {
                    ForEach(SeerrListOrder.offered(for: id)) { Label($0.label(for: id), systemImage: $0.systemImage).tag($0) }
                }
            } label: {
                MenuIcon(systemImage: "arrow.up.arrow.down", label: String(localized: "Sort by \(query.asked.order.label(for: id))"))
            }
            Menu {
                if !SeerrListOrder.isToCome(id) {
                    IdeaRatingPicker(rating: asking(\.asked.rating))
                }
                Toggle("Not in library", isOn: asking(\.notInLibrary))
                if !offeredGenres.isEmpty {
                    Picker("Genre", selection: asking(\.asked.genre)) {
                        Text("Any genre").tag(SeerrGenre?.none)
                        ForEach(offeredGenres, id: \.id) { Text($0.name).tag(SeerrGenre?.some($0)) }
                    }
                }
            } label: {
                MenuIcon(systemImage: "line.3.horizontal.decrease", label: String(localized: "Filter the titles"))
            }
        }
        .accessibilityIdentifier("seerr-list-menus")
    }

    /// The filters on, each a tap away from off.
    private var activeFilters: some View {
        FilterChips {
            if let genre = query.asked.genre {
                FilterChip(title: genre.name) { asking(\.asked.genre).wrappedValue = nil }
                    .accessibilityLabel("\(genre.name) only. Show any genre")
            }
            IdeaRatingChip(rating: asking(\.asked.rating))
            if query.notInLibrary {
                FilterChip(title: String(localized: "Not in library")) { asking(\.notInLibrary).wrappedValue = false }
            }
        }
    }

    /// A part of the query a menu or a chip changes.
    private func asking<Value>(_ part: WritableKeyPath<SeerrListQuery, Value>) -> Binding<Value> {
        Binding {
            query[keyPath: part]
        } set: { value in
            var next = query
            next[keyPath: part] = value
            show(next)
        }
    }

    /// Shows the titles another way: read from their first page when Quai Home has to be asked again.
    private func show(_ next: SeerrListQuery) {
        let again = next.asked != query.asked
        query = next
        if again { readAgain() }
    }

    /// Back to the first page: every one of them when the list is sorted or filtered, its own first titles being in
    /// Seerr's order.
    private func readAgain() {
        pages = SeerrListPages(from: query.asked.isNarrowed ? 1 : firstPage)
        failure = nil
    }

    private func readNext() async {
        while footShown, !Task.isCancelled {
            let (asked, number) = (query.asked, pages.next)
            do {
                let page = try await connection.seerrListPage(of: id, page: number, asked: asked)
                // Asked another way meanwhile: this page is of the list from before.
                guard !Task.isCancelled, asked == query.asked, number == pages.next else { return }
                kindsRead.formUnion(page.titles.map(\.titleKind))
                pages.took(page)
                return
            } catch {
                guard !Task.isCancelled, asked == query.asked else { return }
                // With no title above it, the screen says why.
                if shown.isEmpty {
                    footShown = false
                    failure = error.message(replacing: failure)
                    return
                }
                // Else the page is asked again while the foot stays on screen: the list isn't cut short for a
                // call that failed.
                try? await Task.sleep(for: .seconds(5))
            }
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
