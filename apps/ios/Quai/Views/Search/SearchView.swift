import SwiftUI

/// The Search tab: a title typed or dictated, Radarr's and Sonarr's results, and the one to add or request. Before
/// a search, in a home with Seerr, its genres, its studios and networks as rows of logos, then the Seerr lists (GLOSSARY: Seerr
/// list) as rows of posters, which the button beside the microphone shows or hides, and its long press chooses among.
/// Opened by the Lock Screen widget (keyboard up) and the control (already listening), and by another app: on a text, or on
/// one title's page (GLOSSARY: Title link).
struct SearchView: View {
    @Environment(Connection.self) private var connection
    @Binding var link: SearchLink?
    @Binding var titleLink: TitleLink?
    /// The title a link named, while Radarr and Sonarr are asked for it.
    @State private var named: TitleLink?
    @State private var query: String
    @State private var results: Components.Schemas.SearchResults?
    /// The text they answer: the one typed may already be another.
    @State private var answered: String?
    /// All results, or the movies or series only, when they are of both kinds.
    @State private var kind = KindFilter.all
    @State private var error: String?
    /// What an add or a request just changed, until the next search; the pages a result opens.
    @State private var requests = TitleRequests()
    @State private var dictation = Dictation()
    /// Why this iPhone's choice of Seerr lists wasn't kept.
    @State private var choosing = Asking()
    @FocusState private var fieldFocused: Bool

    init(link: Binding<SearchLink?>, titleLink: Binding<TitleLink?> = .constant(nil), query: String = "") {
        _link = link
        _titleLink = titleLink
        _query = State(initialValue: query)
    }

    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The home's Seerr lists, in Seerr's order: none in a home without Seerr, or while Seerr was never read.
    private var seerrLists: [SeerrList] { connection.seerrLists?.items ?? [] }
    /// The movies' genres and the series', at the top.
    private var genreShelves: [SeerrGenreShelf] { connection.seerrGenresShown?.shelves ?? [] }
    /// Its studios and its networks, over the lists.
    private var logoRows: [SeerrLogos] { connection.seerrLists?.logoRows ?? [] }
    /// What this iPhone chose of them: shown or hidden, and the ones unchecked.
    private var chosen: SeerrListsOnSearch { connection.seerrListsOnSearch }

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
            .refreshable {
                await connection.loadSeerrLists(now: true)
                await connection.loadSeerrGenresShown()
            }
            .background(Palette.background.ignoresSafeArea())
            .navigationTitle("Search")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                if !seerrLists.isEmpty || !logoRows.isEmpty || !genreShelves.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) { seerrListsButton }
                }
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
        // Always under the title: iOS 27 no longer turns the Search tab into the field, and the drawer's own choice
        // hides it until the screen is pulled down.
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Movies and series")
        .searchFocused($fieldFocused)
        .task(id: trimmed) { await search(trimmed) }
        .onChange(of: dictation.transcript) { _, heard in
            if dictation.isListening, !heard.isEmpty { query = heard }
        }
        .onChange(of: link, initial: true) { _, opened in
            guard let opened else { return }
            link = nil
            if let text = opened.query {
                // Its results, not the keyboard over them.
                requests.close()
                query = text
            } else if opened.listen {
                listen()
            } else {
                fieldFocused = true
            }
        }
        .onChange(of: titleLink, initial: true) { _, opened in
            guard let opened else { return }
            titleLink = nil
            dictation.cancel()
            fieldFocused = false
            requests.close()
            query = ""
            named = opened
        }
        .task(id: named) { await open(named) }
        .onAppear {
            dictation.finished = { text in query = text }
            requests.requested = { _ in await connection.loadSeerrLists() }
        }
        .onDisappear { dictation.cancel() }
        .task {
            // To open a result that's already there on its library page.
            if !connection.isRead(\.library) { await connection.loadLibrary() }
            // What this iPhone chose of the Seerr lists, when the Search opened before the Home was read.
            if !connection.isRead(\.devicePreferences) { try? await connection.readPreferences() }
        }
        .titleRequests(requests)
        .failureAlert(choosing)
    }

    /// Beside the microphone: a tap shows or hides the Seerr lists, a long press chooses the ones shown.
    private var seerrListsButton: some View {
        Menu {
            ForEach(genreShelves) { checkbox($0.id, $0.name) }
            ForEach(logoRows) { checkbox($0.id, $0.name) }
            ForEach(seerrLists) { checkbox($0.id, $0.name) }
        } label: {
            Image(systemName: SeerrListTile.symbol)
                .foregroundStyle(chosen.shown ? Palette.accent : Palette.secondaryText)
        } primaryAction: {
            choose(chosen.toggled())
        }
        // Several to check: the menu stays open.
        .menuActionDismissBehavior(.disabled)
        .accessibilityLabel(chosen.shown ? "Hide Seerr's lists" : "Show Seerr's lists")
        .accessibilityIdentifier("seerr-lists-button")
    }

    private func checkbox(_ id: String, _ name: String) -> some View {
        Toggle(name, isOn: Binding(get: { chosen.isChecked(id) }, set: { choose(chosen.checking(id, $0)) }))
    }

    private func choose(_ lists: SeerrListsOnSearch) {
        choosing.run(felt: false) { try await connection.choose(lists) }
    }

    @ViewBuilder private var content: some View {
        if let notice = requests.notice {
            MessageTile(title: requests.noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
        }
        if case .denied = dictation.state {
            MessageTile(
                title: String(localized: "Dictation is off"),
                message: String(localized: "Allow the microphone in iPhone Settings, or type."),
                systemImage: "mic.slash.fill",
                color: Palette.toFix
            )
        } else if case let .failed(message) = dictation.state {
            MessageTile(title: String(localized: "Couldn't listen"), message: message, systemImage: "mic.slash.fill", color: Palette.toFix)
        }
        if let error {
            MessageTile.failure(String(localized: "Can't search"), error)
        }
        if trimmed.isEmpty {
            if named != nil {
                ScreenLoading()
            } else if !dictation.isListening {
                let genres = chosen.rows(of: genreShelves)
                let logos = chosen.rows(of: logoRows)
                let rows = chosen.rows(of: seerrLists)
                if genres.isEmpty, logos.isEmpty, rows.isEmpty {
                    SearchHint(listen: listen)
                }
                ForEach(genres) { SeerrGenreRow(shelf: $0) }
                ForEach(logos) { SeerrLogoRow(row: $0) }
                ForEach(rows) { list in
                    SeerrListRow(list: list, state: { requests.state(of: $0) }, open: { requests.open($0, in: connection) })
                }
            }
        } else if let results {
            switch results.status {
            case .notConfigured:
                MessageTile(title: String(localized: "No Radarr or Sonarr"), message: String(localized: "Add Radarr or Sonarr in the console."), systemImage: "magnifyingglass", color: Palette.toFix)
            case .outdated:
                MessageTile(title: String(localized: "Update Quai Home"), message: String(localized: "Update Quai Home to search."), systemImage: "arrow.down.circle.fill", color: Palette.toFix)
            case .unavailable:
                MessageTile.failure(String(localized: "Radarr and Sonarr didn't answer"), String(localized: "Try again in a moment."))
            case .ok:
                if results.items.isEmpty {
                    if answered == trimmed {
                        MessageTile(title: String(localized: "Nothing found"), message: String(localized: "Nothing for “\(trimmed)”."), systemImage: "magnifyingglass")
                    } else if error == nil {
                        ScreenLoading()
                    }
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
            ScreenLoading()
        }
    }

    private func listen() {
        fieldFocused = false
        requests.notice = nil
        Task { await dictation.start() }
    }

    /// The page of the title a link named. One Radarr and Sonarr don't know, or a home that doesn't answer, leaves
    /// the Search as it opens: there to type the title instead.
    private func open(_ link: TitleLink?) async {
        guard let link else { return }
        let found = try? await connection.search(link.searchText)
        guard !Task.isCancelled else { return }
        named = nil
        if let result = found.flatMap({ link.title(among: $0.items) }) { requests.open(result, in: connection) }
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
            answered = text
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
            TileLabel(title: String(localized: "Movies and series"), systemImage: "magnifyingglass", color: Palette.requests)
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
            Text(transcript.isEmpty ? String(localized: "Say a movie or a series.") : transcript)
                .font(QuaiFont.body)
                .foregroundStyle(transcript.isEmpty ? Palette.secondaryText : Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
