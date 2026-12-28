import SwiftUI

/// Spotted (GLOSSARY): the titles Spotarr found behind the links the home sent it, laid out as the
/// Library is, sorted and filtered on the iPhone. A cell opens its Share's page, where each Candidate has
/// Add or Request and opens its title. Followed while an Identification is on its way.
struct SpottedView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @State private var kind = KindFilter.all
    @State private var genre: String?
    @State private var source: String?
    /// Not kept: Spotted opens from its tile, in the tile's order, the titles spotted last first.
    @State private var sort = SpottedSort.recent
    /// Kept on the iPhone: one who only wants what isn't in the library chooses it once.
    @AppStorage(SpottedShow.storageKey) private var show = SpottedShow.everything
    /// The Library's own: one choice for both screens.
    @AppStorage(LibraryLayout.storageKey) private var layout = LibraryLayout.posters
    @AppStorage(SpottedFacts.storageKey) private var facts = SpottedFacts()
    @State private var search = ""
    @FocusState private var searching: Bool
    @State private var requests = TitleRequests()
    /// A Share's page, over the screen.
    @State private var opened: OpenedShare?
    /// The sheet a link is pasted in.
    @State private var linking = false

    private var list: Components.Schemas.Spotted? { connection.spotted }

    /// The titles as they stand now: one just added reads In library before the list is read again.
    private var items: [SpottedTitle] {
        (list?.items ?? []).map { item in
            var item = item
            item.title.state = requests.state(of: item.title)
            return item
        }
    }

    private var query: SpottedQuery {
        SpottedQuery(kind: kind, show: show, genre: genre, source: source, sort: sort, search: search)
    }

    private var cells: [SpottedCell] {
        guard let list else { return [] }
        return query.cells(of: .init(items: items, shares: list.shares, status: list.status, unavailable: list.unavailable, unavailableSince: list.unavailableSince))
    }

    private var activeGenre: String? { query.activeGenre(in: items) }
    private var activeSource: String? { query.activeSource(in: items) }
    private var isNarrowed: Bool { show != .everything || activeGenre != nil || activeSource != nil }
    /// Read again every few seconds: only while an Identification is on its way, the app in front and nothing over the screen.
    private var follows: Bool {
        list?.isIdentifying == true && scenePhase == .active && opened == nil && !linking && !requests.coversItsScreen
    }

    var body: some View {
        Screen {
            ScreenHeader(eyebrow: summary.uppercased(), title: String(localized: "Spotted"))
        } content: {
            controls
            KindPicker(selection: $kind)
            if isNarrowed { activeFilters }
            ReadStates(\.spotted, failing: String(localized: "Can't load what was spotted"), isEmpty: cells.isEmpty) {
                if let unavailable = list?.unavailable, !unavailable.isEmpty {
                    ScreenNote(unavailable.inLibraryUnknown)
                }
                if let notice = requests.notice {
                    MessageTile(title: requests.noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
                }
            } empty: {
                if let list { empty(list) }
            }
            // The search's keyboard put away before a page opens, as the Library does.
            SpottedCells(cells: cells, layout: layout, facts: facts) { spotted in
                searching = false
                requests.open(spotted.title, in: connection)
            } openShare: { share in
                searching = false
                opened = share
            }
        }
        .safeAreaInset(edge: .bottom) {
            SearchField(prompt: "Search spotted", text: $search, focused: $searching)
                .accessibilityIdentifier("spotted-search")
                .padding(.horizontal, Metrics.gutter)
                .padding(.bottom, 8)
        }
        .refreshable { await connection.loadSpotted() }
        .task {
            requests.requested = { _ in await connection.loadSpotted() }
            await connection.loadSpotted()
            if !connection.isRead(\.library) { await connection.loadLibrary() }
        }
        .task(id: follows) { await follow() }
        .titleRequests(requests)
        .sheet(item: $opened) { share in
            ShareView(id: share.id, source: share.source)
        }
        .sheet(isPresented: $linking) { NewShareSheet() }
    }

    /// "7 titles"; "Loading…" while it loads, "Not loaded" after a failure.
    private var summary: String {
        guard let list else { return connection.awaits(\.spotted) ? String(localized: "Loading…") : String(localized: "Not loaded") }
        return list.counted
    }

    /// Link on the left; on the right, the order and what shows (which titles, posters or cards).
    private var controls: some View {
        HStack {
            Button { linking = true } label: {
                Label("Link", systemImage: "link")
                    .font(QuaiFont.bodyEmphasized)
                    .foregroundStyle(Palette.primaryText)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: Capsule())
            .accessibilityIdentifier("spotted-link")
            Spacer()
            MenuCapsule {
                Menu {
                    Picker("Sort by", selection: $sort) {
                        ForEach(SpottedSort.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
                    }
                } label: {
                    MenuIcon(systemImage: "arrow.up.arrow.down", label: String(localized: "Sort by \(sort.label)"))
                }
                Menu {
                    filters
                    Picker("Layout", selection: $layout) {
                        ForEach(LibraryLayout.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
                    }
                    Section("On posters") {
                        ForEach(SpottedFact.allCases) { Toggle($0.label, isOn: $facts[$0]) }
                    }
                    // Several to choose: the menu stays open, over the posters they change.
                    .menuActionDismissBehavior(.disabled)
                } label: {
                    MenuIcon(systemImage: "line.3.horizontal.decrease", label: String(localized: "Show \(show.label)"))
                }
            }
        }
    }

    /// Which titles show; then the genres and the sources the list has, each a menu of its own.
    @ViewBuilder private var filters: some View {
        Picker("Show", selection: $show) {
            ForEach(SpottedShow.allCases) { Text($0.label).tag($0) }
        }
        let genres = query.genres(of: items)
        if !genres.isEmpty {
            Picker("Genre", selection: Binding(get: { activeGenre }, set: { genre = $0 })) {
                Text("Any genre").tag(String?.none)
                ForEach(genres) { Text($0.label).tag(String?.some($0.name)) }
            }
            .pickerStyle(.menu)
        }
        let sources = query.sources(of: items)
        if !sources.isEmpty {
            Picker("Source", selection: Binding(get: { activeSource }, set: { source = $0 })) {
                Text("Any source").tag(String?.none)
                ForEach(sources) { Text($0.label).tag(String?.some($0.name)) }
            }
            .pickerStyle(.menu)
        }
    }

    /// The filters on, each a tap away from off.
    private var activeFilters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                if show != .everything {
                    FilterChip(title: show.label) { show = .everything }
                        .accessibilityLabel("\(show.label) only. Show everything")
                }
                if let activeGenre {
                    FilterChip(title: activeGenre) { genre = nil }
                        .accessibilityLabel("\(activeGenre) only. Show any genre")
                }
                if let activeSource {
                    FilterChip(title: activeSource) { source = nil }
                        .accessibilityLabel("\(activeSource) only. Show any source")
                }
            }
        }
    }

    @ViewBuilder private func empty(_ list: Components.Schemas.Spotted) -> some View {
        if list.status == .notConfigured {
            MessageTile(title: String(localized: "No Spotarr"), message: String(localized: "Add Spotarr in the console."), systemImage: ServiceLook.symbol("spotarr"), color: Palette.toFix)
        } else if list.status == .unavailable {
            MessageTile(title: String(localized: "Spotarr didn't answer"), message: list.silentText, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
        } else if list.items.isEmpty, list.shares.isEmpty {
            MessageTile(title: String(localized: "Nothing spotted yet"), message: String(localized: "Send Spotarr a link."), systemImage: ServiceLook.symbol("spotarr"), color: ServiceLook.color("spotarr"))
        } else {
            MessageTile(
                title: String(localized: "Nothing to show"),
                message: search.isEmpty ? String(localized: "No title passes these filters.") : String(localized: "No title matches \u{201C}\(search)\u{201D}."),
                systemImage: "line.3.horizontal.decrease",
                color: Palette.library
            )
        }
    }

    /// Followed (GLOSSARY: Follow): the list read again until no Identification is on its way.
    private func follow() async {
        guard follows else { return }
        await SpottedFollow.each { await connection.loadSpotted() }
    }
}
