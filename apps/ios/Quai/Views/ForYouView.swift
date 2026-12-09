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

/// For you's ideas 20 at a time: Other ideas shows the next 20, and after the last ones the first
/// again. Quai Home keeps the 100 best.
struct IdeaBatch: Equatable {
    static let size = 20
    private(set) var index = 0

    /// Where the batch starts in `count` ideas: back at the first when the list got shorter.
    private func start(_ count: Int) -> Int {
        let start = index * Self.size
        return start < count ? start : 0
    }

    func ideas(_ all: [Suggestion]) -> [Suggestion] {
        let start = start(all.count)
        return Array(all[start..<min(start + Self.size, all.count)])
    }

    /// The next 20, or the first 20 after the last ones.
    func next(count: Int) -> IdeaBatch {
        var next = IdeaBatch()
        let following = start(count) / Self.size + 1
        if following * Self.size < count { next.index = following }
        return next
    }

    /// Other ideas shows only when there are more than 20.
    static func offered(count: Int) -> Bool { count > size }

    /// "21–40 of 87".
    func range(count: Int) -> String {
        let start = start(count)
        return "\(start + 1)–\(min(start + Self.size, count)) of \(count)"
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

/// For you (GLOSSARY): ideas of titles to add, from TMDB's recommendations for the titles the home
/// added last. Add in a tap; a long press hides an idea for the whole home.
struct ForYouView: View {
    @Environment(Connection.self) private var connection
    @State private var filter = ForYouFilter.all
    @State private var batch = IdeaBatch()
    @State private var requests = TitleRequests()
    @State private var hideFailure: String?

    private var list: Components.Schemas.Suggestions? { connection.suggestions }
    private var ideas: [Suggestion] { list?.items ?? [] }
    /// The kind chosen: the ideas Other ideas goes through.
    private var chosen: [Suggestion] { filter.apply(ideas) }
    private var shown: [Suggestion] { batch.ideas(chosen) }

    /// The header's id: Other ideas scrolls back to it.
    private static let top = "top"

    var body: some View {
        ScrollViewReader { scroll in
            screen(scroll)
        }
        .refreshable { await connection.loadSuggestions(now: true) }
        .task {
            requests.requested = { _ in await connection.loadSuggestions() }
            await connection.loadSuggestions()
            if connection.library == nil { await connection.loadLibrary() }
        }
        .titleRequests(requests)
        .alert("Couldn't hide it", isPresented: Binding(get: { hideFailure != nil }, set: { if !$0 { hideFailure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(hideFailure ?? "")
        }
    }

    private func screen(_ scroll: ScrollViewProxy) -> some View {
        Screen {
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
            if Set(ideas.map(\.title.kind)).count > 1 {
                HStack(spacing: 8) {
                    ForEach(ForYouFilter.allCases, id: \.self) { option in
                        Chip(title: option.title, selected: filter == option) {
                            filter = option
                            batch = IdeaBatch()
                        }
                    }
                }
            }
            if connection.awaits(list, failure: connection.suggestionsError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if let list, shown.isEmpty {
                empty(list)
            }
            ForEach(shown) { idea in
                row(idea)
            }
            if IdeaBatch.offered(count: chosen.count) {
                Button {
                    batch = batch.next(count: chosen.count)
                    withAnimation { scroll.scrollTo(Self.top, anchor: .top) }
                } label: {
                    Label("Other ideas", systemImage: "arrow.triangle.2.circlepath")
                }
                .buttonStyle(PillButtonStyle(prominent: false))
                .padding(.top, 4)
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

    /// "Ideas 21–40 of 87 · From the titles added last · TMDB, via Seerr".
    private var footnote: String {
        let source = "From the titles added last · TMDB, via Seerr"
        guard IdeaBatch.offered(count: chosen.count) else { return source }
        return "Ideas \(batch.range(count: chosen.count)) · " + source
    }

    private func row(_ idea: Suggestion) -> some View {
        SearchResultRow(
            result: idea.title,
            state: requests.state(of: idea.title),
            busy: requests.isWorking(on: idea.title),
            note: Because.line(idea.because)
        ) {
            requests.request(idea.title, in: connection)
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .onTapGesture { requests.open(idea.title, in: connection) }
        .accessibilityAddTraits(.isButton)
        .contextMenu {
            if requests.state(of: idea.title) == .requestable {
                Button(RequestButton.request.label(requests: connection.requestsThroughSeerr), systemImage: "plus") { requests.request(idea.title, in: connection) }
            }
            Button("Not interested", systemImage: "nosign", role: .destructive) { hide(idea) }
        }
    }

    @ViewBuilder private func empty(_ list: Components.Schemas.Suggestions) -> some View {
        switch list.status {
        case .notConfigured:
            MessageTile(title: "No Seerr", message: "Add Seerr in the console: the ideas come from TMDB through it.", systemImage: ForYouTile.symbol, color: Palette.toFix)
        case .unavailable, .ok:
            MessageTile(title: "No ideas yet", message: "They come from the titles added last: add a few, and come back.", systemImage: ForYouTile.symbol, color: Palette.library)
        }
    }

    private func hide(_ idea: Suggestion) {
        Task {
            do {
                try await connection.hide(idea)
            } catch {
                hideFailure = error.message(replacing: hideFailure)
            }
        }
    }
}
