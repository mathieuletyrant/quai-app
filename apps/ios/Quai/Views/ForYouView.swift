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
    @State private var requests = TitleRequests()
    @State private var hideFailure: String?

    private var list: Components.Schemas.Suggestions? { connection.suggestions }
    private var ideas: [Suggestion] { list?.items ?? [] }
    private var shown: [Suggestion] { filter.apply(ideas) }

    var body: some View {
        Screen {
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
            if Set(ideas.map(\.title.kind)).count > 1 {
                HStack(spacing: 8) {
                    ForEach(ForYouFilter.allCases, id: \.self) { option in
                        Chip(title: option.title, selected: filter == option) { filter = option }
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
            if !ideas.isEmpty {
                Text("From the titles added last · TMDB, via Seerr")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 4)
            }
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
