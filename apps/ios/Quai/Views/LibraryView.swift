import SwiftUI

typealias LibraryItem = Components.Schemas.LibraryItem

extension Components.Schemas.LibraryItem: Identifiable {}

extension Components.Schemas.LibraryItem {
    var kindLabel: String { kind == .movie ? "Movie" : "Series" }

    /// "Movie · 2024"
    var caption: String { [kindLabel, year.map { String($0) }].compactMap(\.self).joined(separator: " · ") }

    /// The grid's caption: a movie without its file that Radarr waits for (wanted, or not out yet)
    /// says its release day, past or to come, "Movie · 17 Nov 2026"; every other title, its year.
    func gridCaption(locale: Locale = .current) -> String {
        guard status == .wanted || status == .notAvailable,
              let day = releaseDay.flatMap({ Format.day($0, locale: locale) }) else { return caption }
        return "\(kindLabel) · \(day)"
    }

    /// The poster of the grid and of the title's detail: one size, so opening a title shows the
    /// image the grid already loaded instead of loading another.
    var posterThumbnail: URL? { PosterSize.grid.url(posterUrl) }

    var serviceName: String { kind.serviceName }
}

extension Components.Schemas.TitleKind {
    /// Where a title of this kind is.
    var serviceName: String { self == .movie ? "Radarr" : "Sonarr" }
    /// Delete's name for it, on its button as on its confirmation.
    var deleteLabel: String { self == .movie ? "Delete movie" : "Delete series" }
}

/// A movie or a series, whatever lists it.
protocol Kinded {
    var titleKind: Components.Schemas.TitleKind { get }
}

extension LibraryItem: Kinded { var titleKind: Components.Schemas.TitleKind { kind } }
extension SearchResult: Kinded { var titleKind: Components.Schemas.TitleKind { kind } }
extension Suggestion: Kinded { var titleKind: Components.Schemas.TitleKind { title.kind } }
extension FilmographyEntry: Kinded { var titleKind: Components.Schemas.TitleKind { title.kind } }

/// All titles, or the movies or the series only: the Library's, Search's, For you's and a
/// filmography's segmented control.
enum KindFilter: String, CaseIterable, Identifiable {
    case all = "All", movies = "Movies", series = "Series"
    var id: Self { self }

    func includes(_ title: some Kinded) -> Bool {
        switch self {
        case .all: true
        case .movies: title.titleKind == .movie
        case .series: title.titleKind == .series
        }
    }

    func apply<Title: Kinded>(_ titles: [Title]) -> [Title] {
        self == .all ? titles : titles.filter { includes($0) }
    }

    /// Worth a choice only when the titles are of both kinds.
    static func offered(for titles: [some Kinded]) -> Bool {
        Set(titles.map(\.titleKind)).count > 1
    }
}

/// The segmented All, Movies, Series.
struct KindPicker: View {
    @Binding var selection: KindFilter

    var body: some View {
        Picker("Show", selection: $selection) {
            ForEach(KindFilter.allCases) { Text($0.rawValue).tag($0) }
        }
        .pickerStyle(.segmented)
    }
}

/// Which titles show, whatever their kind: all of them, or only those on disk, downloading, missing or not out yet.
enum LibraryFilter: Hashable, CaseIterable {
    case all, onDisk, downloading, wanted, notOutYet

    var label: String {
        switch self {
        case .all: "Everything"
        case .onDisk: "On disk"
        case .downloading: "Downloading"
        case .wanted: "Wanted"
        case .notOutYet: "Not out yet"
        }
    }

    func includes(_ item: LibraryItem) -> Bool {
        switch self {
        case .all: true
        case .onDisk: item.status == .available
        case .downloading: item.status == .downloading
        case .wanted: item.status == .wanted
        case .notOutYet: item.status == .notAvailable
        }
    }
}

/// The Library tab: the home's movies and series, as posters, small posters or cards, searched, sorted and
/// filtered on the iPhone.
struct LibraryView: View {
    @Environment(Connection.self) private var connection
    @State private var scope = KindFilter.all
    @Binding var filter: LibraryFilter
    /// The Add button: the Search tab, to request a title.
    var openSearch: () -> Void = {}
    @AppStorage(LibrarySort.storageKey) private var sort = LibrarySort.standard
    @AppStorage(LibraryLayout.storageKey) private var layout = LibraryLayout.posters
    @AppStorage(PosterFacts.storageKey) private var posterFacts = PosterFacts()
    @State private var search = ""
    @State private var selected: LibraryItem?
    /// The title a long press asked to delete.
    @State private var toDelete: TitleToDelete?
    @State private var trailerFailure: String?
    /// The title the A to Z index asked to scroll to.
    @State private var jump: LibraryItem.ID?
    /// The titles shown, worked out once for each change rather than at each drawing.
    @State private var memo = LibraryShown()

    private var inScope: [LibraryItem] { memo.inScope(connection.library?.items ?? [], scope) }
    private var shown: [LibraryItem] {
        memo.titles(.init(items: connection.library?.items ?? [], scope: scope, filter: filter, sort: sort, search: search))
    }
    private var indexed: Bool { sort == .title && shown.count > 12 }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                Screen {
                    TabHeader(eyebrow: summary, title: "Library")
                } content: {
                    controls
                    KindPicker(selection: $scope)
                    if filter != .all { activeFilter }
                    if let error = connection.libraryError {
                        MessageTile(title: "Can't load the library", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                    }
                    if let unavailable = connection.library?.unavailable, !unavailable.isEmpty {
                        Text(unavailableNote(unavailable))
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.secondaryText)
                            .padding(.horizontal, 4)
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
                LibrarySearchField(text: $search)
                    .padding(.horizontal, Metrics.gutter)
                    .padding(.bottom, 8)
            }
            // Read each time the tab opens (`RootView`).
            .refreshable { await connection.loadLibrary() }
        }
        .sheet(item: $selected) { item in
            TitleSheet { TitleDetailView(item: item) }
                .titleSheetSize()
        }
        .deleteTitleSheet($toDelete)
        .alert("No trailer to watch", isPresented: Binding(get: { trailerFailure != nil }, set: { if !$0 { trailerFailure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(trailerFailure ?? "")
        }
    }

    private func menu(for item: LibraryItem) -> some View {
        LibraryItemMenu(
            item: item,
            trailerFailed: { trailerFailure = $0 },
            delete: { toDelete = TitleToDelete(id: item.id, title: item.title) }
        )
    }

    /// "137 titles · 759 GB free"; "Loading…" while it loads, "Not loaded" after a failure.
    private var summary: String {
        guard let library = connection.library else {
            return connection.awaits(connection.library, failure: connection.libraryError) ? "Loading…" : "Not loaded"
        }
        var parts = [library.items.count == 1 ? "1 title" : "\(library.items.count) titles"]
        if let disk = library.disk {
            parts.append("\(Format.bytes(disk.freeBytes)) free")
        }
        return parts.joined(separator: " · ")
    }

    private func unavailableNote(_ services: [Components.Schemas.LibraryService]) -> String {
        let names = services.map { $0 == .radarr ? "Radarr" : "Sonarr" }.joined(separator: " and ")
        return "\(names) didn't answer: \(services.count == 1 ? "its" : "their") titles are missing. Pull to try again."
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
            HStack(spacing: 0) {
                Menu {
                    Picker("Sort by", selection: $sort) {
                        ForEach(LibrarySort.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
                    }
                } label: {
                    MenuIcon(systemImage: "arrow.up.arrow.down", label: "Sort by \(sort.label)")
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
                    MenuIcon(systemImage: "line.3.horizontal.decrease", label: "Show \(filter.label)")
                }
            }
            .glassEffect(.regular.interactive(), in: Capsule())
        }
    }

    /// "Wanted · 5": a filter's name with how many of the scope's titles it keeps.
    private func filterTitle(_ filter: LibraryFilter) -> String {
        filter == .all ? filter.label : "\(filter.label) · \(inScope.filter(filter.includes).count)"
    }

    /// The filter on, a tap away from showing everything again.
    private var activeFilter: some View {
        HStack {
            Chip(title: "\(filterTitle(filter))  ✕", selected: true) { filter = .all }
                .accessibilityLabel("\(filter.label) only. Show everything")
            Spacer()
        }
    }

    @ViewBuilder private var titles: some View {
        if connection.library != nil, shown.isEmpty {
            MessageTile(
                title: filter == .all && search.isEmpty ? "Nothing here yet" : "Nothing to show",
                message: !search.isEmpty
                    ? "No title matches \u{201C}\(search)\u{201D}."
                    : filter == .all ? "Movies from Radarr and series from Sonarr show up here." : "No title matches this filter.",
                systemImage: "film.stack",
                color: Palette.accent
            )
        } else if connection.awaits(connection.library, failure: connection.libraryError) {
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        } else {
            switch layout {
            case .posters:
                grid(TitleColumns.posters, spacing: 14) { PosterCell(item: $0, facts: posterFacts) }
            case .smallPosters:
                grid(TitleColumns.smallPosters, spacing: TitleColumns.smallPosterSpacing) { SmallPosterCell(item: $0, facts: posterFacts) }
            case .list:
                grid(TitleColumns.cards, spacing: Metrics.tileSpacing) { LibraryCard(item: $0) }
            }
        }
    }

    /// The titles shown, each opening its page, with its long press.
    private func grid(_ columns: [GridItem], spacing: CGFloat, cell: @escaping (LibraryItem) -> some View) -> some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: spacing) {
            ForEach(shown) { item in
                Button { selected = item } label: { cell(item) }
                    .buttonStyle(.plain)
                    .contextMenu { menu(for: item) }
                    .id(item.id)
                    .accessibilityIdentifier("title-\(item.id)")
            }
        }
        .padding(.top, 4)
        .padding(.trailing, indexed ? 14 : 0)
    }
}

/// The search at the foot of the Library, over the titles.
struct LibrarySearchField: View {
    @Binding var text: String
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Palette.secondaryText)
            TextField("Search library", text: $text)
                .focused($focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .foregroundStyle(Palette.primaryText)
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Palette.tertiaryText)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear the search")
            }
        }
        .font(QuaiFont.body)
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
        .glassEffect(.regular.interactive(), in: Capsule())
        .accessibilityIdentifier("library-search")
    }
}

/// The letters down the screen's edge, when the titles are A to Z: a tap or a slide jumps to them.
struct LetterIndex: View {
    let letters: [String]
    let jump: (String) -> Void
    @State private var current: String?

    private let letterHeight: CGFloat = 16

    var body: some View {
        VStack(spacing: 0) {
            ForEach(letters, id: \.self) { letter in
                Text(letter)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Palette.accent)
                    .frame(width: 16, height: letterHeight)
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { drag in
                    let index = Int((drag.location.y - 6) / letterHeight)
                    guard letters.indices.contains(index), letters[index] != current else { return }
                    current = letters[index]
                    jump(letters[index])
                }
                .onEnded { _ in current = nil }
        )
        .sensoryFeedback(.selection, trigger: current)
        .padding(.trailing, 2)
        .accessibilityElement()
        .accessibilityLabel("Index")
        .accessibilityAdjustableAction { direction in
            let at = current.flatMap(letters.firstIndex(of:)) ?? -1
            let next = direction == .increment ? at + 1 : at - 1
            guard letters.indices.contains(next) else { return }
            current = letters[next]
            jump(letters[next])
        }
    }
}

/// A title as a card: its poster with where it stands and its quality, then its year, length,
/// story and genres.
struct LibraryCard: View {
    let item: LibraryItem

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 8) {
                Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 14)
                StatusPill(item: item)
                if let quality = item.quality {
                    Text(quality)
                        .font(.system(.caption, weight: .bold))
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: 26)
                        .background(Palette.raised, in: Capsule())
                }
            }
            .frame(width: 108)
            .largestTextSizeInFixedRoom()
            VStack(alignment: .leading, spacing: 5) {
                Text(item.title)
                    .font(.system(.title3, weight: .bold))
                    .tracking(-0.3)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                if let year = item.year {
                    Text(String(year))
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.secondaryText)
                }
                if let runtime = item.runtimeLabel {
                    Label(runtime, systemImage: "film")
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.primaryText)
                }
                if let overview = item.overview {
                    Text(overview)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .lineLimit(5)
                        .padding(.top, 2)
                }
                if let genres = item.genres, !genres.isEmpty {
                    Text(genres.prefix(3).joined(separator: ", "))
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundStyle(Palette.secondaryText)
                        .oneLineUnlessLarge()
                        .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(14)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// Where a title stands, under its poster on a card: "Complete", "8 of 10", "Wanted"…
struct StatusPill: View {
    let item: LibraryItem

    var body: some View {
        let pill = item.statusPill
        Label {
            Text(pill.text)
        } icon: {
            if let symbol = pill.systemImage { Image(systemName: symbol) }
        }
        .font(.system(.caption, weight: .bold))
        .foregroundStyle(pill.color)
        .lineLimit(1)
        .frame(maxWidth: .infinity, minHeight: 26)
        .background(pill.color.opacity(0.18), in: Capsule())
    }
}

/// What a card's pill says, its symbol and its color.
struct Pill {
    let text: String
    var systemImage: String?
    let color: Color
}

extension LibraryItem {
    /// What the card's pill says: a movie on disk, a series whole or how much of it, or why not.
    var statusPill: Pill {
        switch status {
        case .available:
            if let episodes, episodes.total > 0, episodes.have < episodes.total {
                return Pill(text: "\(episodes.have) of \(episodes.total)", color: Palette.ok)
            }
            return Pill(text: "Complete", systemImage: "checkmark", color: Palette.ok)
        case .downloading:
            return Pill(text: progress.map(Format.percent) ?? "Downloading", systemImage: "arrow.down", color: Palette.downloads)
        case .wanted:
            return Pill(text: "Wanted", color: Palette.wantedText)
        case .notAvailable:
            return Pill(text: "Not out yet", color: Palette.secondaryText)
        case .notMonitored:
            return Pill(text: "Not monitored", color: Palette.tertiaryText)
        }
    }
}

/// One poster of the grid, 2:3, with its title and caption under it.
struct PosterCell: View {
    let item: LibraryItem
    var facts = PosterFacts()

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 12)
                .overlay(alignment: .top) { PosterMarks(item: item, facts: facts.of(item)).padding(6) }
            Text(item.title)
                .font(.system(.caption, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
            Text(item.gridCaption())
                .font(.system(.caption2))
                .foregroundStyle(Palette.tertiaryText)
                .lineLimit(1)
        }
        .largestTextSizeInFixedRoom()
        .accessibilityElement(children: .combine)
    }
}

/// One poster of the small posters, 2:3, with nothing under it: VoiceOver says what isn't written.
struct SmallPosterCell: View {
    let item: LibraryItem
    var facts = PosterFacts()

    var body: some View {
        Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 10)
            .overlay(alignment: .top) { PosterMarks(item: item, facts: facts.of(item), oneColumn: true).padding(4) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(item.spokenPoster(facts: facts))
    }
}

/// Over a poster's top: its facts down the left, its status on the right, where the first fact
/// leaves it the room; else the facts start under the status.
struct PosterMarks: View {
    let item: LibraryItem
    let facts: [PosterFact]
    /// On a small poster, where hardly a fact fits beside the status: all down the left, the status first.
    var oneColumn = false

    var body: some View {
        if oneColumn {
            VStack(alignment: .leading, spacing: 4) {
                StatusBadge(item: item).lineLimit(1)
                ForEach(facts, content: badge)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            ViewThatFits(in: .horizontal) {
                marks(beside: facts.prefix(1), under: facts.dropFirst())
                marks(beside: [], under: facts[...])
            }
        }
    }

    private func marks(beside: ArraySlice<PosterFact>, under: ArraySlice<PosterFact>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 0) {
                ForEach(beside, content: badge)
                Spacer(minLength: 4)
                StatusBadge(item: item)
            }
            ForEach(under, content: badge)
        }
    }

    private func badge(_ fact: PosterFact) -> some View {
        Badge(text: fact.text(of: item) ?? "", fill: Palette.posterFactFill, color: Palette.inkOnDeep)
            .lineLimit(1)
            .accessibilityLabel(fact.spoken(of: item) ?? "")
    }
}

/// "wanted" or the download's percent, on the poster's corner. Nothing once on disk, nor when
/// Radarr or Sonarr isn't looking for it (not monitored, or not out yet).
struct StatusBadge: View {
    let item: LibraryItem

    var body: some View {
        switch item.status {
        case .available, .notAvailable, .notMonitored:
            EmptyView()
        case .wanted:
            Badge(text: "wanted", fill: Palette.wantedFill, color: Palette.wantedText)
        case .downloading:
            Badge(text: item.progress.map(Format.percent) ?? "downloading", fill: Palette.downloadingFill, color: Palette.downloads)
        }
    }
}
