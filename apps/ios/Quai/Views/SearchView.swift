import SwiftUI

typealias SearchResult = Components.Schemas.SearchResult
typealias TitleState = Components.Schemas.TitleState
typealias SeasonChoice = Components.Schemas.SeasonChoice

extension SearchResult: Identifiable {
    /// By its TMDB id; a series Sonarr links to none, by its TVDB id.
    var id: String {
        if let tmdbId { return "\(kind.rawValue):\(tmdbId)" }
        return "\(kind.rawValue):tvdb:\(tvdbId ?? 0)"
    }

    /// "Movie · 2021"
    var facts: String {
        var parts = [kind == .movie ? "Movie" : "Series"]
        if let year { parts.append(String(year)) }
        return parts.joined(separator: " · ")
    }

    /// Its page's: "Series · 2024 · 1h 00m · HBO".
    var pageFacts: String {
        ([facts, Format.runtime(runtimeMinutes), network] as [String?]).compactMap(\.self).joined(separator: " · ")
    }

    /// The same title in Radarr or Sonarr, by its TMDB id, or a series' TVDB id (Sonarr may not
    /// know its TMDB id).
    func match(in library: Components.Schemas.Library?) -> LibraryItem? {
        library?.items.first { item in
            guard item.kind.rawValue == kind.rawValue else { return false }
            if let tmdbId, item.tmdbId == tmdbId { return true }
            if let tvdbId, item.tvdbId == tvdbId { return true }
            return false
        }
    }

    /// Its button: none for a title this iPhone would request that Seerr can't name (no TMDB id).
    func button(_ state: TitleState, requests: Bool) -> RequestButton? {
        requests && tmdbId == nil ? nil : state.requestButton(for: kind)
    }
}

extension LibraryItem {
    /// A series of the library as the add flow takes it, to add or request more of its seasons.
    /// Nil for a movie, or a series without an id. Sonarr's TMDB id of 0 (it links none) is left
    /// out: Seerr can't name it, Sonarr adds it by its TVDB id.
    var moreSeasons: SearchResult? {
        let linked = tmdbId.flatMap { $0 > 0 ? $0 : nil }
        guard kind == .series, linked != nil || tvdbId != nil else { return nil }
        return SearchResult(kind: .series, tmdbId: linked, tvdbId: tvdbId, title: title, year: year, posterUrl: posterUrl, overview: overview, state: .partial)
    }
}

/// The button a search result offers: add (or request) the title, or more seasons of a series.
enum RequestButton {
    case request
    case moreSeasons

    /// "Add", "Request more seasons": an iPhone that requests through Seerr requests.
    func label(requests: Bool, short: Bool = false) -> String {
        switch self {
        case .request: requests ? "Request" : "Add"
        case .moreSeasons: short ? "More" : (requests ? "Request more seasons" : "Add more seasons")
        }
    }
}

extension TitleState {
    /// A series partly in the library can still get the others: the season picker says which. A
    /// title waiting for approval in Seerr (approved in Requests), or in the library, has none.
    func requestButton(for kind: Components.Schemas.TitleKind) -> RequestButton? {
        switch self {
        case .requestable: .request
        case .partial: kind == .series ? .moreSeasons : nil
        case .requested, .available: nil
        }
    }
}

/// The Search tab: a title typed or dictated, Radarr's and Sonarr's results, and the one to add or request. Opened by
/// the Lock Screen widget (keyboard up) and the control (already listening).
struct SearchView: View {
    @Environment(Connection.self) private var connection
    @Binding var link: SearchLink?
    @State private var query: String
    @State private var results: Components.Schemas.SearchResults?
    /// All results, or the movies or series only, when they are of both kinds.
    @State private var kind = KindFilter.all
    @State private var error: String?
    /// What an add or a request just changed, until the next search; the pages a result opens.
    @State private var requests = TitleRequests()
    @State private var dictation = Dictation()
    @FocusState private var fieldFocused: Bool

    init(link: Binding<SearchLink?>, query: String = "") {
        _link = link
        _query = State(initialValue: query)
    }

    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                    if dictation.isListening {
                        ListeningCard(transcript: dictation.transcript) { dictation.stop() }
                    }
                    content
                }
                // Full width even when empty: otherwise the column collapses to its padding and
                // the loader grows out of it, a narrow vertical band, as the keyboard animates.
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Metrics.gutter)
                .padding(.top, 8)
                .padding(.bottom, Metrics.tabBarClearance)
            }
            .scrollDismissesKeyboard(.immediately)
            .background(Palette.background.ignoresSafeArea())
            .navigationTitle("Search")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        if dictation.isListening { dictation.stop() } else { listen() }
                    } label: {
                        Image(systemName: dictation.isListening ? "stop.fill" : "mic.fill")
                    }
                    .accessibilityLabel(dictation.isListening ? "Stop dictation" : "Dictate a title")
                }
            }
        }
        .searchable(text: $query, prompt: "Movies and series")
        .searchFocused($fieldFocused)
        .task(id: trimmed) { await search(trimmed) }
        .onChange(of: dictation.transcript) { _, heard in
            if dictation.isListening, !heard.isEmpty { query = heard }
        }
        .onChange(of: link, initial: true) { _, opened in
            guard let opened else { return }
            link = nil
            if opened.listen { listen() } else { fieldFocused = true }
        }
        .onAppear {
            dictation.finished = { text in query = text }
        }
        .onDisappear { dictation.cancel() }
        .task {
            // To open a result that's already there on its library page.
            if connection.library == nil { await connection.loadLibrary() }
        }
        .titleRequests(requests)
    }

    @ViewBuilder private var content: some View {
        if let notice = requests.notice {
            MessageTile(title: requests.noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
        }
        if case .denied = dictation.state {
            MessageTile(
                title: "Dictation is off",
                message: "Allow the microphone in iPhone Settings, or type.",
                systemImage: "mic.slash.fill",
                color: Palette.toFix
            )
        } else if case let .failed(message) = dictation.state {
            MessageTile(title: "Couldn't listen", message: message, systemImage: "mic.slash.fill", color: Palette.toFix)
        }
        if let error {
            MessageTile(title: "Can't search", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
        }
        if trimmed.isEmpty {
            if !dictation.isListening { SearchHint(listen: listen) }
        } else if let results {
            switch results.status {
            case .notConfigured:
                MessageTile(title: "No Radarr or Sonarr", message: "Add Radarr or Sonarr in the console.", systemImage: "magnifyingglass", color: Palette.toFix)
            case .outdated:
                MessageTile(title: "Update Quai Home", message: "Update Quai Home to search.", systemImage: "arrow.down.circle.fill", color: Palette.toFix)
            case .unavailable:
                MessageTile(title: "Radarr and Sonarr didn't answer", message: "Try again in a moment.", systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            case .ok:
                if results.items.isEmpty {
                    MessageTile(title: "Nothing found", message: "Nothing for “\(trimmed)”.", systemImage: "magnifyingglass")
                }
                let offered = KindFilter.offered(for: results.items)
                if offered {
                    KindPicker(selection: $kind)
                }
                ForEach(offered ? kind.apply(results.items) : results.items) { result in
                    SearchResultRow(result: result, state: requests.state(of: result), busy: requests.isWorking(on: result)) {
                        requests.request(result, in: connection)
                    }
                    .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
                    .onTapGesture { requests.open(result, in: connection) }
                    .accessibilityAddTraits(.isButton)
                }
            }
        } else if error == nil {
            // From the first letter, while the search waits for a pause and while Radarr and Sonarr answer.
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        }
    }

    private func listen() {
        fieldFocused = false
        requests.notice = nil
        Task { await dictation.start() }
    }

    private func search(_ text: String) async {
        guard !text.isEmpty else {
            results = nil
            error = nil
            return
        }
        // Typing: wait for a pause before searching. The last results stay until new ones come.
        error = nil
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        do {
            let found = try await connection.search(text)
            guard !Task.isCancelled else { return }
            results = found
            requests.states = [:]
            error = nil
        } catch {
            guard !Task.isCancelled else { return }
            self.error = error.message(replacing: self.error)
        }
    }
}

/// Before anything is typed: what the search does, and the microphone.
private struct SearchHint: View {
    let listen: () -> Void

    var body: some View {
        Tile {
            TileLabel(title: "Movies and series", systemImage: "magnifyingglass", color: Palette.requests)
            Text("Type or say a title.")
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
            Button(action: listen) {
                Label("Say a title", systemImage: "mic.fill")
            }
            .buttonStyle(PillButtonStyle())
        }
    }
}

/// A title the library doesn't have (GLOSSARY: Title preview): what Radarr or Sonarr say of it, the
/// Add (or Request) button, and, with Seerr, its title info (Cast & Crew, Where to watch,
/// Recommendations, Studios).
struct SearchResultDetail: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    let result: SearchResult
    let state: TitleState
    /// What adding or requesting from this page just did.
    var notice: String?
    var noticeTitle = "Added"
    /// Set on a page pushed in a title's sheet: closes the sheet.
    var closeSheet: (() -> Void)?
    let request: () -> Void
    @Environment(\.openURL) private var openURL
    @State private var info: TitleInfo?

    private var shortcuts: [TitleShortcut] {
        info?.trailer.map { trailer in [.trailer { openURL(trailer) }] } ?? []
    }

    private var stateLine: (text: String, color: Color) {
        switch state {
        case .available: ("In library", Palette.ok)
        case .requested: ("Requested", Palette.requests)
        case .partial: ("Some seasons in library", Palette.requests)
        case .requestable: ("Not in library", Palette.secondaryText)
        }
    }

    var body: some View {
        TitlePage(
            poster: result.posterUrl,
            title: result.title,
            facts: [result.pageFacts, Rating.label(info?.rating ?? result.rating)].compactMap(\.self).joined(separator: " · "),
            genres: result.genres.flatMap { $0.isEmpty ? nil : $0.prefix(3).joined(separator: ", ") },
            status: stateLine,
            shortcuts: shortcuts,
            close: closeSheet == nil ? { dismiss() } : nil
        ) {
            if let notice {
                MessageTile(title: noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
            }
            if let button = result.button(state, requests: connection.requestsThroughSeerr) {
                Button(button.label(requests: connection.requestsThroughSeerr), action: request)
                    .buttonStyle(PillButtonStyle())
            }
        } details: {
            StoryCard(overview: result.overview)
            if let info {
                TitleInfoSections(info: info)
            }
        }
        .posterBackdrop(PosterSize.grid.url(result.posterUrl))
        .pushedInTitleSheet(closeSheet, shortcuts: shortcuts)
        .task(id: result.id) {
            guard connection.reaches(.seerr), let tmdbId = result.tmdbId else { return }
            info = try? await connection.titleInfo(result.kind, tmdbId: tmdbId)
        }
    }
}

/// While the microphone is on: what it heard so far, and a button to stop.
private struct ListeningCard: View {
    let transcript: String
    let stop: () -> Void

    var body: some View {
        Card(spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "waveform")
                    .font(.system(.title3, weight: .semibold))
                    .foregroundStyle(Palette.requests)
                    .symbolEffect(.variableColor.iterative, options: .repeating)
                Text("Listening…")
                    .font(QuaiFont.headline)
                    .foregroundStyle(Palette.primaryText)
                Spacer()
                Button("Done", action: stop).buttonStyle(FixButtonStyle(prominent: false))
            }
            Text(transcript.isEmpty ? "Say a movie or a series." : transcript)
                .font(QuaiFont.body)
                .foregroundStyle(transcript.isEmpty ? Palette.secondaryText : Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// One title found: its poster, what it is, and where it stands or the Add (or Request) button.
struct SearchResultRow: View {
    @Environment(Connection.self) private var connection
    let result: SearchResult
    let state: TitleState
    let busy: Bool
    /// Why it is listed: For you's "Because you watched Dune".
    var note: String?
    let request: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            PosterThumbnail(url: PosterSize.small.url(result.posterUrl), width: 52, cornerRadius: 10) {
                SymbolSquare(systemImage: result.kind == .movie ? "film" : "tv", color: Palette.requests, size: 52)
            }
            .frame(width: 52, height: 78)
            VStack(alignment: .leading, spacing: 3) {
                Text(result.title)
                    .font(.system(.callout, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text([result.facts, Rating.label(result.rating)].compactMap(\.self).joined(separator: " · "))
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                if let note {
                    Text(note)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                        .lineLimit(2)
                } else if let overview = result.overview {
                    Text(overview)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                        .lineLimit(2)
                }
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 8)
            // As wide as its label: FixButtonStyle fills the width it's given, and in a row it took
            // as much as the title and its line, cutting them.
            trailing.fixedSize()
        }
        .padding(12)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }

    /// This iPhone requests through Seerr: Request, else Add.
    private var requests: Bool { connection.requestsThroughSeerr }

    @ViewBuilder private var trailing: some View {
        if busy {
            ProgressView()
        } else {
            switch result.button(state, requests: requests) {
            case .request:
                Button(RequestButton.request.label(requests: requests), action: request).buttonStyle(FixButtonStyle())
            case .moreSeasons:
                Button(RequestButton.moreSeasons.label(requests: requests, short: true), action: request)
                    .buttonStyle(FixButtonStyle(prominent: false))
                    .accessibilityLabel(RequestButton.moreSeasons.label(requests: requests))
            case nil:
                switch state {
                case .available, .partial:
                    Badge(text: "In library", fill: Palette.ok.opacity(0.18), color: Palette.ok)
                case .requested:
                    Badge(text: "Requested", fill: Palette.requests.opacity(0.18), color: Palette.requests)
                case .requestable:
                    EmptyView()
                }
            }
        }
    }
}

extension SeasonChoice {
    var label: String { "Season \(number)" }

    var stateLabel: String {
        switch state {
        case .available: "In library"
        case .partial: "Partly in library"
        case .requested: "Requested"
        case .requestable: episodes.map { $0 == 1 ? "1 episode" : "\($0) episodes" } ?? ""
        }
    }
}
