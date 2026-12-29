import SwiftUI

/// The rating For you's ideas, or a Seerr list's titles, have at least (TMDB's, out of 10).
enum IdeaRating: Double, CaseIterable {
    case any = 0, seven = 7, eight = 8

    /// In the menu: "Any rating", "7 and more".
    var title: String { self == .any ? String(localized: "Any rating") : String(localized: "\(Int(rawValue)) and more") }
    /// On its chip: "7+".
    var short: String { "\(Int(rawValue))+" }

    /// An idea nobody rated passes only when any rating does.
    func includes(_ idea: Suggestion) -> Bool { self == .any || (idea.title.rating ?? 0) >= rawValue }
}

/// The rating to choose, in a list's filter menu.
struct IdeaRatingPicker: View {
    @Binding var rating: IdeaRating

    var body: some View {
        Picker("Rating", selection: $rating) {
            ForEach(IdeaRating.allCases, id: \.self) { Text($0.title).tag($0) }
        }
    }
}

/// The rating chosen, on its chip: none for any.
struct IdeaRatingChip: View {
    @Binding var rating: IdeaRating

    var body: some View {
        if rating != .any {
            FilterChip(title: rating.short) { rating = .any }
                .accessibilityLabel("Rated \(rating.title) only. Show any rating")
        }
    }
}

/// For you's filters (GLOSSARY: For you): the ideas it lists. A kind, a genre, a rating, and
/// only the ideas from what the home watched.
struct IdeaFilters: Equatable {
    var kind = KindFilter.all
    /// One of TMDB's genres, as the ideas name it; nil: any.
    var genre: String?
    var rating = IdeaRating.any
    var watchedOnly = false

    /// A filter beyond the kind is on: shown as a chip, a tap away from off.
    var isNarrowed: Bool { genre != nil || rating != .any || watchedOnly }

    /// The kind's ideas. Once they are all of one kind no picker offers the other: a kind picked
    /// before (its last idea added, or set aside) keeps none out.
    private func ofKind(_ ideas: [Suggestion]) -> [Suggestion] {
        KindFilter.offered(for: ideas) ? kind.apply(ideas) : ideas
    }

    func apply(_ ideas: [Suggestion]) -> [Suggestion] {
        ofKind(ideas).filter { idea in
            (genre.map { idea.genres?.contains($0) == true } ?? true)
                && rating.includes(idea)
                && (!watchedOnly || idea.watched?.isEmpty == false)
        }
    }

    /// The genres to choose from: those of the kind's ideas, each once, by name.
    func genres(of ideas: [Suggestion]) -> [String] {
        Set(ofKind(ideas).flatMap { $0.genres ?? [] }).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    /// Under the ideas listed: "87 ideas", "1 idea".
    static func counted(_ count: Int) -> String { String(localized: "\(count) ideas") }

    /// How many of the kind's ideas have a genre: "Drama · 12".
    func count(of genre: String, in ideas: [Suggestion]) -> Int {
        ofKind(ideas).filter { $0.genres?.contains(genre) == true }.count
    }

    /// Another kind: a genre none of its ideas has (a movie's, for series) is let go.
    mutating func choose(_ kind: KindFilter, of ideas: [Suggestion]) {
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
        let ago = formatter.localizedString(for: min(checked, now), relativeTo: now)
        return String(localized: "Checked \(ago)")
    }

    /// Seerr silent keeps the last ideas: since when.
    var silentText: String? {
        guard status == .unavailable else { return nil }
        guard let since = unavailableSince else { return String(localized: "Seerr didn't answer: the ideas are as they were.") }
        let time = Date(timeIntervalSince1970: since).formatted(date: .omitted, time: .shortened)
        return String(localized: "Seerr didn't answer since \(time): the ideas are as they were then.")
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
    @State private var asking = Asking()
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
                if !connection.isRead(\.library) { await connection.loadLibrary() }
            }
            .titleRequests(requests)
            .failureAlert(asking)
    }

    private var screen: some View {
        Screen(swipeableRows: true) {
            ScreenHeader(title: String(localized: "For you"), subtitle: list?.checkedText()) {
                if !ideas.isEmpty { filterMenu }
            }
        } content: {
            ReadStates(\.suggestions, failing: String(localized: "Can't load the ideas"), isEmpty: shown.isEmpty) {
                if let silent = list?.silentText {
                    ScreenNote(silent)
                }
                if let notice = requests.notice {
                    MessageTile(title: requests.noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
                }
                if KindFilter.offered(for: ideas) {
                    // Another kind lets go of a genre none of its ideas has.
                    KindPicker(selection: Binding(get: { filters.kind }, set: { filters.choose($0, of: ideas) }))
                }
                if filters.isNarrowed {
                    activeFilters
                }
            } empty: {
                if let list { empty(list) }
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

    /// The genre, the rating and what the home watched, on the header as the Library's filter is.
    private var filterMenu: some View {
        MenuCapsule {
            Menu {
                if !genres.isEmpty {
                    Picker("Genre", selection: $filters.genre) {
                        Text("Any genre").tag(String?.none)
                        ForEach(genres, id: \.self) { genre in
                            Text("\(genre) · \(filters.count(of: genre, in: ideas))").tag(String?.some(genre))
                        }
                    }
                }
                IdeaRatingPicker(rating: $filters.rating)
                if someWatched {
                    Toggle("From what you watched", systemImage: "eye", isOn: $filters.watchedOnly)
                }
            } label: {
                MenuIcon(systemImage: "line.3.horizontal.decrease", label: String(localized: "Filter the ideas"))
            }
        }
        .disabled(working)
        .accessibilityIdentifier("for-you-filters")
    }

    /// The filters on, each a tap away from off.
    private var activeFilters: some View {
        FilterChips {
            if let genre = filters.genre {
                FilterChip(title: genre) { filters.genre = nil }
                    .accessibilityLabel("\(genre) only. Show any genre")
            }
            IdeaRatingChip(rating: $filters.rating)
            if filters.watchedOnly {
                FilterChip(title: String(localized: "Watched")) { filters.watchedOnly = false }
                    .accessibilityLabel("From what you watched only. Show every idea")
            }
        }
    }

    /// "87 ideas · From what you watched and added last · TMDB, via Seerr", and how to swipe: the
    /// rows show no menu of their own.
    private var footnote: String {
        // None listed (the filters keep none): no "0 ideas".
        (shown.isEmpty ? "" : IdeaFilters.counted(shown.count) + " · ") + String(localized: "From what you watched and added last · TMDB, via Seerr\nSwipe an idea left to hide it, right to add it. Long-press it for no more ideas from a title.")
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
            Label(String(localized: "\(aside.count) titles set aside"), systemImage: "text.badge.minus")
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
                title: String(localized: "Nothing for these filters"),
                message: ideas.count == 1 ? String(localized: "The one idea doesn't pass them: take one off.") : String(localized: "None of the \(ideas.count) ideas passes them all: take one off."),
                systemImage: "line.3.horizontal.decrease",
                color: Palette.library
            )
        } else if list.status == .notConfigured {
            MessageTile(title: String(localized: "No Seerr"), message: String(localized: "Add Seerr in the console: the ideas come from TMDB through it."), systemImage: ForYouTile.symbol, color: Palette.toFix)
        } else {
            MessageTile(title: String(localized: "No ideas yet"), message: String(localized: "They come from what you watch and add: add a few titles, and come back."), systemImage: ForYouTile.symbol, color: Palette.library)
        }
    }

    private func hide(_ idea: Suggestion) {
        asking.run(failing: String(localized: "Couldn't hide it")) { try await connection.hide(idea) }
    }

    private func setAside(_ source: Components.Schemas.IdeaSource) {
        workOut(failing: String(localized: "Couldn't set it aside")) { try await connection.setAside(source) }
    }

    private func bringBack(_ source: Components.Schemas.IdeaSource) {
        workOut(failing: String(localized: "Couldn't bring it back")) { try await connection.bringBack(source) }
    }

    /// Ideas worked out again on Quai Home (a title set aside or brought back): the rows greyed
    /// while it does.
    private func workOut(failing title: String, _ change: @escaping @MainActor () async throws -> Void) {
        withAnimation(.smooth) { working = true }
        asking.run(failing: title) { try await change() } ended: { withAnimation(.smooth) { working = false } }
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

    /// What each says. Swiped, one short word: iOS draws a swipe's button round only over a short one, as
    /// Transfers' are; VoiceOver still reads the whole.
    nonisolated static func words(swiped: Bool) -> (alreadySeen: String, notInterested: String) {
        swiped ? (String(localized: "Seen"), String(localized: "Skip")) : (String(localized: "Already seen"), String(localized: "Not interested"))
    }

    private var alreadySeen: some View {
        Button(Self.words(swiped: swiped).alreadySeen, systemImage: "eye", action: hide)
            .accessibilityLabel(Self.words(swiped: false).alreadySeen)
    }

    private var notInterested: some View {
        Button(Self.words(swiped: swiped).notInterested, systemImage: "nosign", role: .destructive, action: hide)
            .accessibilityLabel(Self.words(swiped: false).notInterested)
    }
}
