import SwiftUI

typealias LibraryItem = Components.Schemas.LibraryItem

/// The Library tab: the home's movies and series, as posters, small posters or cards, searched, sorted and
/// filtered on the iPhone.
struct LibraryView: View {
    @Environment(Connection.self) private var connection
    @State private var scope = KindFilter.all
    /// Its own: only the Library's menu and its chip change it.
    @State private var filter: LibraryFilter
    /// The Add button: the Search tab, to request a title.
    private let openSearch: () -> Void
    @AppStorage(LibrarySort.storageKey) private var sort = LibrarySort.standard
    @AppStorage(LibraryLayout.storageKey) private var layout = LibraryLayout.posters
    @AppStorage(PosterFacts.storageKey) private var posterFacts = PosterFacts()
    @State private var search = ""
    @FocusState private var searching: Bool
    /// A title's page, Delete's confirmation or a trailer's failure, over the screen.
    @State private var opening = TitleOpening()
    /// The title the A to Z index asked to scroll to.
    @State private var jump: LibraryItem.ID?
    /// The titles shown, worked out once for each change rather than at each drawing.
    @State private var memo = LibraryShown()

    /// On a filter already, for the screenshots.
    init(filter: LibraryFilter = .all, openSearch: @escaping () -> Void = {}) {
        _filter = State(initialValue: filter)
        self.openSearch = openSearch
    }

    private var inScope: [LibraryItem] { memo.inScope(connection.library?.items ?? [], scope) }
    private var query: LibraryShown.Query {
        .init(items: connection.library?.items ?? [], scope: scope, filter: filter, sort: sort, search: search)
    }
    private var shown: [LibraryItem] { memo.titles(query) }
    /// None until the library is read: a 0 would say it is empty.
    private var counts: [KindFilter: Int] { connection.library == nil ? [:] : memo.counts(query) }
    private var indexed: Bool { sort == .title && shown.count > 12 }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                Screen {
                    TabHeader(eyebrow: summary, title: String(localized: "Library"))
                } content: {
                    controls
                    KindPicker(selection: $scope, counts: counts)
                    if filter != .all { activeFilter }
                    if let error = connection.failure(of: \.library) {
                        MessageTile.failure(String(localized: "Can't load the library"), error)
                    }
                    if let unavailable = connection.library?.unavailable, !unavailable.isEmpty {
                        ScreenNote(unavailable.titlesMissing)
                    }
                    titles
                }
                .overlay(alignment: .trailing) {
                    if indexed {
                        LetterIndex(letters: memo.letters(of: shown)) { letter in
                            jump = LibraryIndex.firstTitle(for: letter, in: shown)
                        }
                    }
                }
                .onChange(of: jump) { _, id in
                    guard let id else { return }
                    proxy.scrollTo(id, anchor: .top)
                    jump = nil
                }
            }
            .safeAreaInset(edge: .bottom) {
                SearchField(prompt: "Search library", text: $search, focused: $searching)
                    .accessibilityIdentifier("library-search")
                    .padding(.horizontal, Metrics.gutter)
                    .padding(.bottom, 8)
            }
            // Read each time the tab opens (`RootView`).
            .refreshable { await connection.loadLibrary(now: true) }
        }
        .titleOpening($opening)
    }

    /// "137 titles · 759 GB free"; "Loading…" while it loads, "Not loaded" after a failure.
    private var summary: String {
        guard let library = connection.library else {
            return connection.awaits(\.library) ? String(localized: "Loading…") : String(localized: "Not loaded")
        }
        var parts = [String(localized: "\(library.items.count) titles")]
        if let disk = library.disk {
            parts.append(String(localized: "\(Format.bytes(disk.freeBytes)) free"))
        }
        return parts.joined(separator: " · ")
    }

    /// Add on the left; on the right, the order and what shows (which titles, posters or cards).
    private var controls: some View {
        HStack {
            Button(action: openSearch) {
                Label("Add", systemImage: "plus")
                    .font(QuaiFont.bodyEmphasized)
                    .foregroundStyle(Palette.primaryText)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: Capsule())
            .accessibilityIdentifier("library-add")
            Spacer()
            MenuCapsule {
                Menu {
                    Picker("Sort by", selection: $sort) {
                        ForEach(LibrarySort.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
                    }
                } label: {
                    MenuIcon(systemImage: "arrow.up.arrow.down", label: String(localized: "Sort by \(sort.label)"))
                }
                Menu {
                    Picker("Show", selection: $filter) {
                        ForEach(LibraryFilter.allCases, id: \.self) { Text(filterTitle($0)).tag($0) }
                    }
                    Picker("Layout", selection: $layout) {
                        ForEach(LibraryLayout.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
                    }
                    if layout.showsPosterFacts {
                        Section("On posters") {
                            ForEach(PosterFact.allCases) { Toggle($0.label, isOn: $posterFacts[$0]) }
                        }
                        // Several to choose: the menu stays open, over the posters they change.
                        .menuActionDismissBehavior(.disabled)
                    }
                } label: {
                    MenuIcon(systemImage: "line.3.horizontal.decrease", label: String(localized: "Show \(filter.label)"))
                }
            }
        }
    }

    /// "Wanted · 5": a filter's name with how many of the scope's titles it keeps.
    private func filterTitle(_ filter: LibraryFilter) -> String {
        filter == .all ? filter.label : "\(filter.label) · \(inScope.filter(filter.includes).count)"
    }

    /// The filter on, a tap away from showing everything again.
    private var activeFilter: some View {
        HStack {
            FilterChip(title: filterTitle(filter)) { filter = .all }
                .accessibilityLabel("\(filter.label) only. Show everything")
            Spacer()
        }
    }

    @ViewBuilder private var titles: some View {
        if connection.library != nil, shown.isEmpty {
            MessageTile(
                title: filter == .all && search.isEmpty ? String(localized: "Nothing here yet") : String(localized: "Nothing to show"),
                message: !search.isEmpty
                    ? String(localized: "No title matches \u{201C}\(search)\u{201D}.")
                    : filter == .all ? String(localized: "Movies from Radarr and series from Sonarr show up here.") : String(localized: "No title matches this filter."),
                systemImage: "film.stack",
                color: Palette.accent
            )
        } else if connection.awaits(\.library) {
            ScreenLoading()
        } else {
            // The search's keyboard put away before a title's page opens: left up, iOS gives it back as
            // the page closes, and the page opened again (iOS 26).
            LibraryTitles(titles: shown, indexed: indexed, opening: $opening) { searching = false }
        }
    }
}
