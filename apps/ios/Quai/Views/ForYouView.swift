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

/// For you's filters (GLOSSARY: For you): the ideas it draws from. A kind, a genre, a rating, and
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

/// For you's ideas as shown (GLOSSARY: For you): drawn from the 100 Quai Home keeps, the best
/// more likely, anew each time they show. Other ideas draws others than the ones already shown while
/// enough are left, then starts over.
struct IdeaDraw: Equatable {
    /// How many the screen shows at once.
    static let size = 20

    /// The ids drawn.
    private(set) var ids: [String] = []
    /// Every id drawn since the screen opened: Other ideas draws others.
    private(set) var shown: Set<String> = []

    init() {}

    private init(ids: [String], shown: Set<String>) {
        self.ids = ids
        self.shown = shown
    }

    var isEmpty: Bool { ids.isEmpty }

    /// The ideas drawn that are still in `all` (an idea hidden leaves), best first.
    func ideas(_ all: [Suggestion]) -> [Suggestion] {
        let drawn = Set(ids)
        return all.filter { drawn.contains($0.id) }
    }

    /// The best `count` of the ideas drawn (the Home tile's), else of all of them before a draw.
    func best(_ count: Int, of all: [Suggestion]) -> [Suggestion] {
        Array((isEmpty ? all : ideas(all)).prefix(count))
    }

    /// How likely the idea at `rank` (0: the best) is drawn, against the best: half as likely at
    /// 10, a quarter at 30.
    static func weight(rank: Int) -> Double { 10 / (10 + Double(rank)) }

    /// `count` ideas of `all` (ranked, the best first), others than the ones shown; when fewer are
    /// left, those and the rest from all of them, the ones shown forgotten.
    func next(_ all: [Suggestion], count: Int = size, using random: inout some RandomNumberGenerator) -> IdeaDraw {
        let ranked = Array(all.enumerated())
        var unseen = ranked.filter { !shown.contains($0.element.id) }
        var picked: [String] = []
        var seen = shown
        if unseen.count < count {
            picked = unseen.map(\.element.id)
            seen = []
            unseen = ranked.filter { !picked.contains($0.element.id) }
        }
        while picked.count < count, !unseen.isEmpty {
            let total = unseen.reduce(0) { $0 + Self.weight(rank: $1.offset) }
            var left = Double.random(in: 0..<total, using: &random)
            var index = unseen.count - 1
            for (position, idea) in unseen.enumerated() {
                left -= Self.weight(rank: idea.offset)
                if left < 0 {
                    index = position
                    break
                }
            }
            picked.append(unseen.remove(at: index).element.id)
        }
        return IdeaDraw(ids: picked, shown: seen.union(picked))
    }

    func next(_ all: [Suggestion], count: Int = size) -> IdeaDraw {
        var random = SystemRandomNumberGenerator()
        return next(all, count: count, using: &random)
    }

    /// Other ideas shows only when there are more than the screen shows.
    static func offered(count: Int) -> Bool { count > size }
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
/// and added last, 20 drawn each time it opens. Add in a tap or a swipe right; a swipe left (or a
/// long press) hides an idea for the whole home. Its filters keep the ideas of a kind, a genre, a
/// rating or from what the home watched: the 20 are drawn from those.
struct ForYouView: View {
    @Environment(Connection.self) private var connection
    @State private var filters = IdeaFilters()
    @State private var requests = TitleRequests()
    /// What couldn't be done ("Couldn't hide it"), and why.
    @State private var failureTitle = ""
    @State private var failure: String?
    /// Other ideas is drawing: the rows wait, greyed, so the new ones are seen to come.
    @State private var drawing = false
    /// How many times Other ideas drew: its arrows turn, and the iPhone taps, each time.
    @State private var draws = 0

    private var list: Components.Schemas.Suggestions? { connection.suggestions }
    private var ideas: [Suggestion] { list?.items ?? [] }
    /// The ideas the filters keep: the ones Other ideas goes through.
    private var chosen: [Suggestion] { filters.apply(ideas) }
    /// The genres to filter by: none while Quai Home names none (an older one, or Seerr didn't).
    private var genres: [String] { filters.genres(of: ideas) }
    /// An idea from a title watched: else "From what you watched" would keep nothing.
    private var someWatched: Bool { ideas.contains { $0.watched?.isEmpty == false } }
    /// The Home tile's draw, so its ideas are here; drawn anew on a pull, Other ideas or another filter.
    private var draw: IdeaDraw {
        get { connection.ideaDraw }
        nonmutating set { connection.ideaDraw = newValue }
    }

    private var shown: [Suggestion] { draw.isEmpty ? Array(chosen.prefix(IdeaDraw.size)) : draw.ideas(chosen) }

    /// The header's id: Other ideas scrolls back to it.
    private static let top = "top"

    var body: some View {
        ScrollViewReader { scroll in
            screen(scroll)
        }
        .refreshable {
            await connection.loadSuggestions(now: true)
            draw = IdeaDraw().next(chosen)
        }
        // None drawn yet (not opened from the Home), or every one drawn is gone (hidden, worked out again).
        .onChange(of: chosen.map(\.id), initial: true) {
            if draw.ideas(chosen).isEmpty { draw = IdeaDraw().next(chosen) }
        }
        .onChange(of: filters) { draw = IdeaDraw().next(chosen) }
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

    private func screen(_ scroll: ScrollViewProxy) -> some View {
        Screen(swipeableRows: true) {
            ScreenHeader(title: "For you", subtitle: list?.checkedText())
                .id(Self.top)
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
            if IdeaDraw.offered(count: chosen.count) {
                Button {
                    otherIdeas(scroll)
                } label: {
                    Label("Other ideas", systemImage: "arrow.triangle.2.circlepath")
                        .symbolEffect(.rotate, value: draws)
                }
                .buttonStyle(PillButtonStyle(prominent: false))
                .disabled(drawing)
                .sensoryFeedback(.impact(weight: .light), trigger: draws)
                .padding(.top, 4)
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
            .disabled(drawing)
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

    /// How long the rows wait, greyed, before Other ideas' new ones show: the draw itself is
    /// instant, and without it the list changed under the finger unseen.
    static let drawingPause = Duration.milliseconds(450)

    /// Back to the top, the rows greyed a moment, then the new ones fading in.
    private func otherIdeas(_ scroll: ScrollViewProxy) {
        draws += 1
        withAnimation(.smooth) {
            drawing = true
            scroll.scrollTo(Self.top, anchor: .top)
        }
        Task {
            try? await Task.sleep(for: Self.drawingPause)
            withAnimation(.smooth) {
                draw = draw.next(chosen)
                drawing = false
            }
        }
    }

    /// "87 ideas · From what you watched and added last · TMDB, via Seerr", and how to swipe: the
    /// rows show no menu of their own.
    private var footnote: String {
        let source = "From what you watched and added last · TMDB, via Seerr"
        let counted = IdeaDraw.offered(count: chosen.count) ? "\(chosen.count) ideas · " + source : source
        return counted + "\nSwipe an idea left to hide it, right to add it. Long-press it for no more ideas from a title."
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
        .disabled(drawing)
    }

    /// An idea's row: swiped right to add it, left to hide it; greyed, still, while ideas are drawn.
    @ViewBuilder private func swipeableRow(_ idea: Suggestion) -> some View {
        if drawing {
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
                try await connection.hide(idea)
            } catch {
                fail("Couldn't hide it", error)
            }
        }
    }

    private func setAside(_ source: Components.Schemas.IdeaSource) {
        redraw(failing: "Couldn't set it aside") { try await connection.setAside(source) }
    }

    private func bringBack(_ source: Components.Schemas.IdeaSource) {
        redraw(failing: "Couldn't bring it back") { try await connection.bringBack(source) }
    }

    /// Ideas worked out again on Quai Home (a title set aside or brought back): the rows greyed
    /// while it does, then 20 drawn anew from what it gives.
    private func redraw(failing title: String, _ change: @escaping () async throws -> Void) {
        withAnimation(.smooth) { drawing = true }
        Task {
            do {
                try await change()
            } catch {
                fail(title, error)
            }
            withAnimation(.smooth) {
                draw = IdeaDraw().next(chosen)
                drawing = false
            }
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
