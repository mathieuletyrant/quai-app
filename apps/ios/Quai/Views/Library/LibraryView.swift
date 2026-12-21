import SwiftUI

typealias LibraryItem = Components.Schemas.LibraryItem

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
    @FocusState private var searching: Bool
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
                        MessageTile.failure("Can't load the library", error)
                    }
                    if let unavailable = connection.library?.unavailable, !unavailable.isEmpty {
                        ScreenNote(unavailableNote(unavailable))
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
                LibrarySearchField(text: $search, focused: $searching)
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
        .failureAlert("No trailer to watch", failure: $trailerFailure)
    }

    private func menu(for item: LibraryItem) -> some View {
        LibraryItemMenu(
            item: item,
            trailerFailed: { trailerFailure = $0 },
            delete: {
                searching = false
                toDelete = TitleToDelete(id: item.id, title: item.title)
            }
        )
    }

    /// Opens a title's page, the search's keyboard put away first: left up, iOS gives it back as the
    /// page closes, and the page opened again (iOS 26).
    private func open(_ item: LibraryItem) {
        searching = false
        selected = item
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
            MenuCapsule {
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
                title: filter == .all && search.isEmpty ? "Nothing here yet" : "Nothing to show",
                message: !search.isEmpty
                    ? "No title matches \u{201C}\(search)\u{201D}."
                    : filter == .all ? "Movies from Radarr and series from Sonarr show up here." : "No title matches this filter.",
                systemImage: "film.stack",
                color: Palette.accent
            )
        } else if connection.awaits(connection.library, failure: connection.libraryError) {
            ScreenLoading()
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
                Button { open(item) } label: { cell(item) }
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
    var focused: FocusState<Bool>.Binding

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Palette.secondaryText)
            TextField("Search library", text: $text)
                .focused(focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .foregroundStyle(Palette.primaryText)
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Palette.tertiaryText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, -12)
                .accessibilityLabel("Clear the search")
            }
        }
        .font(QuaiFont.body)
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
        // The whole capsule takes the touch: through the glass alone, a tap beside the icons reached the
        // poster under the field and opened it.
        .contentShape(Capsule())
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
