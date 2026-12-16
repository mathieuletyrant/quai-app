import SwiftUI

/// For you's list, all ideas or a kind's.
enum ForYouFilter: CaseIterable {
    case all, movies, series

    var title: String {
        switch self {
        case .all: "All"
        case .movies: "Movies"
        case .series: "Series"
        }
    }

    func apply(_ ideas: [Suggestion]) -> [Suggestion] {
        switch self {
        case .all: ideas
        case .movies: ideas.filter { $0.title.kind == .movie }
        case .series: ideas.filter { $0.title.kind == .series }
        }
    }
}

/// The rating For you's ideas have at least (TMDB's, out of 10).
enum IdeaRating: Double, CaseIterable {
    case any = 0, seven = 7, eight = 8

    /// In the menu: "Any rating", "7 and more".
    var title: String { self == .any ? "Any rating" : "\(Int(rawValue)) and more" }
    /// On its chip: "7+".
    var short: String { "\(Int(rawValue))+" }

    /// An idea nobody rated passes only when any rating does.
    func includes(_ idea: Suggestion) -> Bool { self == .any || (idea.title.rating ?? 0) >= rawValue }
}

/// For you's filters (GLOSSARY: For you): the ideas it lists. A kind, a genre, a rating, and
/// only the ideas from what the home watched.
struct IdeaFilters: Equatable {
    var kind = ForYouFilter.all
    /// One of TMDB's genres, as the ideas name it; nil: any.
    var genre: String?
    var rating = IdeaRating.any
    var watchedOnly = false

    /// A filter beyond the kind is on: shown as a chip, a tap away from off.
    var isNarrowed: Bool { genre != nil || rating != .any || watchedOnly }

    func apply(_ ideas: [Suggestion]) -> [Suggestion] {
        kind.apply(ideas).filter { idea in
            (genre.map { idea.genres?.contains($0) == true } ?? true)
                && rating.includes(idea)
                && (!watchedOnly || idea.watched?.isEmpty == false)
        }
    }

    /// The genres to choose from: those of the kind's ideas, each once, by name.
    func genres(of ideas: [Suggestion]) -> [String] {
        Set(kind.apply(ideas).flatMap { $0.genres ?? [] }).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    /// Under the ideas listed: "87 ideas", "1 idea".
    static func counted(_ count: Int) -> String { count == 1 ? "1 idea" : "\(count) ideas" }

    /// How many of the kind's ideas have a genre: "Drama · 12".
    func count(of genre: String, in ideas: [Suggestion]) -> Int {
        kind.apply(ideas).filter { $0.genres?.contains(genre) == true }.count
    }

    /// Another kind: a genre none of its ideas has (a movie's, for series) is let go.
    mutating func choose(_ kind: ForYouFilter, of ideas: [Suggestion]) {
        self.kind = kind
        if let genre, !genres(of: ideas).contains(genre) { self.genre = nil }
    }
}

extension Components.Schemas.Suggestions {
    /// "Checked 10 minutes ago": when Quai Home worked the ideas out.
    func checkedText(now: Date = .now, locale: Locale = .current) -> String? {
        guard let checkedAt else { return nil }
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.dateTimeStyle = .named
        let checked = Date(timeIntervalSince1970: checkedAt)
        // A clock a little ahead of the iPhone's: never "in 3 seconds".
        return "Checked " + formatter.localizedString(for: min(checked, now), relativeTo: now)
    }

    /// Seerr silent keeps the last ideas: since when.
    var silentText: String? {
        guard status == .unavailable else { return nil }
        guard let since = unavailableSince else { return "Seerr didn't answer: the ideas are as they were." }
        let time = Date(timeIntervalSince1970: since).formatted(date: .omitted, time: .shortened)
        return "Seerr didn't answer since \(time): the ideas are as they were then."
    }
}

/// For you (GLOSSARY): ideas of titles to add, from TMDB's recommendations for what the home watched
/// and added last, all the ones Quai Home keeps, the best first. Add in a tap or a swipe right; a
/// swipe left (or a long press) hides an idea for the whole home. Its filters keep the ideas of a
/// kind, a genre, a rating or from what the home watched.
struct ForYouView: View {
    @Environment(Connection.self) private var connection
    @State private var filters = IdeaFilters()
    @State private var requests = TitleRequests()
    /// What couldn't be done ("Couldn't hide it"), and why.
    @State private var failureTitle = ""
    @State private var failure: String?
    /// Quai Home works the ideas out again (a title set aside or brought back): the rows wait, greyed.
    @State private var working = false

    private var list: Components.Schemas.Suggestions? { connection.suggestions }
    private var ideas: [Suggestion] { list?.items ?? [] }
    /// The ideas the filters keep, all listed.
    private var shown: [Suggestion] { filters.apply(ideas) }
    /// The genres to filter by: none while Quai Home names none (an older one, or Seerr didn't).
    private var genres: [String] { filters.genres(of: ideas) }
    /// An idea from a title watched: else "From what you watched" would keep nothing.
    private var someWatched: Bool { ideas.contains { $0.watched?.isEmpty == false } }

    var body: some View {
        screen
            .refreshable { await connection.loadSuggestions(now: true) }
            .task {
                requests.requested = { _ in await connection.loadSuggestions() }
                await connection.loadSuggestions()
                if connection.library == nil { await connection.loadLibrary() }
            }
            .titleRequests(requests)
            .alert(failureTitle, isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(failure ?? "")
            }
    }

    private var screen: some View {
        Screen(swipeableRows: true) {
            ScreenHeader(title: "For you", subtitle: list?.checkedText())
        } content: {
            if let error = connection.suggestionsError {
                MessageTile(title: "Can't load the ideas", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            if let silent = list?.silentText {
                Text(silent)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 4)
            }
            if let notice = requests.notice {
                MessageTile(title: requests.noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
            }
            if !ideas.isEmpty {
                filterBar
            }
            if filters.isNarrowed {
                activeFilters
            }
            if connection.awaits(list, failure: connection.suggestionsError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if let list, shown.isEmpty {
                empty(list)
            }
            ForEach(shown) { idea in
                swipeableRow(idea)
            }
            if let aside = list?.setAside, !aside.isEmpty {
                setAsideMenu(aside)
            }
            if !ideas.isEmpty {
                Text(footnote)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 4)
            }
        }
    }

    /// The kinds as chips when the ideas are of both, and the other filters' menu.
    private var filterBar: some View {
        HStack(spacing: 8) {
            if Set(ideas.map(\.title.kind)).count > 1 {
                ForEach(ForYouFilter.allCases, id: \.self) { option in
                    Chip(title: option.title, selected: filters.kind == option) {
                        filters.choose(option, of: ideas)
                    }
                }
            }
            Spacer()
            Menu {
                if !genres.isEmpty {
                    Picker("Genre", selection: $filters.genre) {
                        Text("Any genre").tag(String?.none)
                        ForEach(genres, id: \.self) { genre in
                            Text("\(genre) · \(filters.count(of: genre, in: ideas))").tag(String?.some(genre))
                        }
                    }
                }
                Picker("Rating", selection: $filters.rating) {
                    ForEach(IdeaRating.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                if someWatched {
                    Toggle("From what you watched", systemImage: "eye", isOn: $filters.watchedOnly)
                }
            } label: {
                MenuIcon(systemImage: "line.3.horizontal.decrease", label: "Filter the ideas")
            }
            .glassEffect(.regular.interactive(), in: Capsule())
            .disabled(working)
            .accessibilityIdentifier("for-you-filters")
        }
    }

    /// The filters on, each a tap away from off.
    private var activeFilters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                if let genre = filters.genre {
                    Chip(title: "\(genre)  ✕", selected: true) { filters.genre = nil }
                        .accessibilityLabel("\(genre) only. Show any genre")
                }
                if filters.rating != .any {
                    Chip(title: "\(filters.rating.short)  ✕", selected: true) { filters.rating = .any }
                        .accessibilityLabel("Rated \(filters.rating.title) only. Show any rating")
                }
                if filters.watchedOnly {
                    Chip(title: "Watched  ✕", selected: true) { filters.watchedOnly = false }
                        .accessibilityLabel("From what you watched only. Show every idea")
                }
            }
        }
    }

    /// "87 ideas · From what you watched and added last · TMDB, via Seerr", and how to swipe: the
    /// rows show no menu of their own.
    private var footnote: String {
        // None listed (the filters keep none): no "0 ideas".
        (shown.isEmpty ? "" : IdeaFilters.counted(shown.count) + " · ") + "From what you watched and added last · TMDB, via Seerr\nSwipe an idea left to hide it, right to add it. Long-press it for no more ideas from a title."
    }

    /// "2 titles set aside": each brought back from its menu.
    private func setAsideMenu(_ aside: [Components.Schemas.IdeaSource]) -> some View {
        Menu {
            Section("Ideas from them again") {
                ForEach(aside, id: \.id) { source in
                    Button(source.title, systemImage: "arrow.uturn.backward") { bringBack(source) }
                }
            }
        } label: {
            Label(aside.count == 1 ? "1 title set aside" : "\(aside.count) titles set aside", systemImage: "text.badge.minus")
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.accent)
                .frame(maxWidth: .infinity)
        }
        .disabled(working)
    }

    /// An idea's row: swiped right to add it, left to hide it; greyed, still, while ideas are worked out.
    @ViewBuilder private func swipeableRow(_ idea: Suggestion) -> some View {
        if working {
            row(idea)
                .redacted(reason: .placeholder)
                .opacity(0.6)
                .allowsHitTesting(false)
        } else {
            row(idea)
                .swipeActions(edge: .leading) {
                    if requests.state(of: idea.title) == .requestable {
                        Button(RequestButton.request.label(requests: connection.requestsThroughSeerr), systemImage: "plus") {
                            requests.request(idea.title, in: connection)
                        }
                        .tint(Palette.accent)
                    }
                }
                .swipeActions(edge: .trailing) {
                    HideIdeaButtons(swiped: true) { hide(idea) }
                }
        }
    }

    private func row(_ idea: Suggestion) -> some View {
        SearchResultRow(
            result: idea.title,
            state: requests.state(of: idea.title),
            busy: requests.isWorking(on: idea.title),
            note: Because.line(for: idea),
            request: { requests.request(idea.title, in: connection) }
        )
        .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .onTapGesture { requests.open(idea.title, in: connection) }
        .accessibilityAddTraits(.isButton)
        .contextMenu {
            if requests.state(of: idea.title) == .requestable {
                Button(RequestButton.request.label(requests: connection.requestsThroughSeerr), systemImage: "plus") { requests.request(idea.title, in: connection) }
            }
            HideIdeaButtons { hide(idea) }
            if let sources = idea.sources, !sources.isEmpty {
                Section("No more ideas from") {
                    ForEach(sources, id: \.id) { source in
                        Button(source.title, systemImage: "text.badge.minus") { setAside(source) }
                    }
                }
            }
        }
    }

    @ViewBuilder private func empty(_ list: Components.Schemas.Suggestions) -> some View {
        if !ideas.isEmpty {
            // Ideas there are: the filters keep none.
            MessageTile(
                title: "Nothing for these filters",
                message: ideas.count == 1 ? "The one idea doesn't pass them: take one off." : "None of the \(ideas.count) ideas passes them all: take one off.",
                systemImage: "line.3.horizontal.decrease",
                color: Palette.library
            )
        } else if list.status == .notConfigured {
            MessageTile(title: "No Seerr", message: "Add Seerr in the console: the ideas come from TMDB through it.", systemImage: ForYouTile.symbol, color: Palette.toFix)
        } else {
            MessageTile(title: "No ideas yet", message: "They come from what you watch and add: add a few titles, and come back.", systemImage: ForYouTile.symbol, color: Palette.library)
        }
    }

    private func hide(_ idea: Suggestion) {
        Task {
            do {
                try await Felt.result(await connection.hide(idea))
            } catch {
                fail("Couldn't hide it", error)
            }
        }
    }

    private func setAside(_ source: Components.Schemas.IdeaSource) {
        workOut(failing: "Couldn't set it aside") { try await connection.setAside(source) }
    }

    private func bringBack(_ source: Components.Schemas.IdeaSource) {
        workOut(failing: "Couldn't bring it back") { try await connection.bringBack(source) }
    }

    /// Ideas worked out again on Quai Home (a title set aside or brought back): the rows greyed
    /// while it does.
    private func workOut(failing title: String, _ change: @escaping () async throws -> Void) {
        withAnimation(.smooth) { working = true }
        Task {
            do {
                try await Felt.result(await change())
            } catch {
                fail(title, error)
            }
            withAnimation(.smooth) { working = false }
        }
    }

    private func fail(_ title: String, _ error: Error) {
        failureTitle = title
        failure = error.message(replacing: failure)
    }
}

/// Hides an idea for the whole home, seen already or not wanted: either way, it's never one again.
struct HideIdeaButtons: View {
    /// In a row's swipe: Not interested first, the outer one a full swipe takes.
    var swiped = false
    let hide: () -> Void

    var body: some View {
        if swiped {
            notInterested
            alreadySeen.tint(Palette.secondaryText)
        } else {
            alreadySeen
            notInterested
        }
    }

    private var alreadySeen: some View { Button("Already seen", systemImage: "eye", action: hide) }
    private var notInterested: some View { Button("Not interested", systemImage: "nosign", role: .destructive, action: hide) }
}
