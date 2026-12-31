import SwiftUI

typealias CollectionRef = Components.Schemas.CollectionRef
typealias MovieCollection = Components.Schemas.MovieCollection

extension CollectionRef: Identifiable {}

extension MovieCollection {
    /// How many posters a tile's row holds.
    static let row = 5

    /// How many of its movies are in the library.
    var have: Int { titles.count { $0.state == .available } }

    /// The movies a tile shows: all of them, or those around the open one and how many `more` there are.
    func around(_ tmdbId: Int?) -> (titles: [SearchResult], more: Int) {
        guard titles.count > Self.row else { return (titles, 0) }
        let kept = Self.row - 1
        let open = titles.firstIndex { $0.tmdbId == tmdbId } ?? 0
        let start = min(max(open - 1, 0), titles.count - kept)
        return (Array(titles[start..<start + kept]), titles.count - kept)
    }
}

/// The movies ticked in a collection, to add or request together: every one missing at first.
struct CollectionPicks {
    private var read: MovieCollection
    /// Those left out, by id: a missing movie is ticked unless it is here.
    private var left: Set<String> = []
    /// Where those just sent stand, until the collection read again says it.
    private var sent: [String: TitleState] = [:]

    init(_ read: MovieCollection) {
        self.read = read
    }

    /// Read again: what was left out stays so.
    mutating func update(_ read: MovieCollection) {
        self.read = read
    }

    /// The collection, each movie where it stands now.
    var collection: MovieCollection {
        var now = read
        now.titles = read.titles.map { title in
            guard title.state == .requestable, let state = sent[title.id] else { return title }
            var title = title
            title.state = state
            return title
        }
        return now
    }

    /// The movies neither in the library nor requested.
    var missing: [SearchResult] { collection.titles.filter { $0.state == .requestable } }
    var picked: [SearchResult] { missing.filter(isPicked) }

    func isPicked(_ title: SearchResult) -> Bool { !left.contains(title.id) }

    mutating func toggle(_ title: SearchResult) {
        left.formSymmetricDifference([title.id])
    }

    mutating func markSent(_ title: SearchResult, as state: TitleState) {
        sent[title.id] = state
    }
}

/// On a movie's page, the collection it is part of (GLOSSARY: Collection): how many of its movies the library has,
/// and their posters, the missing ones faded. Its name opens the collection, a poster its movie's own page. Gone when
/// Seerr can't say its movies, or when it has this one alone.
struct CollectionTile: View {
    @Environment(Connection.self) private var connection
    let collection: CollectionRef
    /// The page's own movie, by its TMDB id.
    let open: Int?
    /// Where the collection says the page's movie stands, each time it is read.
    var placed: (TitleState) -> Void = { _ in }
    @State private var read: MovieCollection?
    @State private var hidden = false

    var body: some View {
        if !hidden {
            Card {
                NavigationLink(value: page) {
                    heading
                        // Taller than its line, for a finger.
                        .contentShape(Rectangle().inset(by: -10))
                        .accessibilityElement(children: .combine)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("collection")
                posters
            }
            // Each time the page shows: back from the collection, what was just added is there.
            .task(id: collection.id) { await load() }
        }
    }

    private var page: DiscoverPage { .collection(collection, read: read) }

    private var heading: some View {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
            Text(read?.name ?? collection.name)
                .font(QuaiFont.headline)
                .foregroundStyle(Palette.primaryText)
                .multilineTextAlignment(.leading)
            Image(systemName: "chevron.right")
                .font(.system(.footnote, weight: .semibold))
                .foregroundStyle(Palette.tertiaryText)
                .accessibilityHidden(true)
            Spacer(minLength: 8)
            if let read { CollectionCount(collection: read) }
        }
    }

    /// Five places whatever it holds, so the tile keeps its height once the movies are read.
    private var posters: some View {
        let (titles, more) = read?.around(open) ?? ([], 0)
        let taken = titles.count + (more > 0 ? 1 : 0)
        return HStack(spacing: 10) {
            ForEach(titles) { title in
                // The open movie's page is this one: its poster opens nothing.
                if title.tmdbId == open {
                    poster(title)
                } else {
                    NavigationLink(value: DiscoverPage.title(title)) { poster(title) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(title.title)
                        .accessibilityValue(title.state.badge?.text ?? String(localized: "Not in library"))
                }
            }
            if more > 0 {
                NavigationLink(value: page) {
                    place(Palette.raised).overlay {
                        Text(verbatim: "+\(more)")
                            .font(QuaiFont.headline)
                            .foregroundStyle(Palette.secondaryText)
                            .minimumScaleFactor(0.6)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(read?.name ?? collection.name)
            }
            ForEach(taken..<max(taken, MovieCollection.row), id: \.self) { _ in
                if read == nil { place(Palette.raised).shimmering() } else { place(.clear) }
            }
        }
    }

    private func poster(_ title: SearchResult) -> some View {
        let isOpen = title.tmdbId == open
        return Poster(url: PosterSize.small.url(title.posterUrl), title: title.title, cornerRadius: 9)
            .opacity(isOpen || title.state == .available ? 1 : 0.32)
            .overlay {
                if isOpen {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(Palette.primaryText, lineWidth: 2)
                        .padding(-4)
                }
            }
    }

    private func place(_ color: Color) -> some View {
        RoundedRectangle(cornerRadius: 9, style: .continuous)
            .fill(color)
            .aspectRatio(2.0 / 3.0, contentMode: .fit)
    }

    private func load() async {
        do {
            let found = try await connection.collection(collection.id)
            read = found
            hidden = found.titles.count < 2
            if let title = found.titles.first(where: { $0.tmdbId == open }) { placed(title.state) }
        } catch {
            hidden = read == nil && !error.isCancellation
        }
    }
}

/// "2 of 5": how many of a collection's movies the library has.
private struct CollectionCount: View {
    let collection: MovieCollection

    var body: some View {
        Text("\(collection.have) of \(collection.titles.count)")
            .font(QuaiFont.subheadline.monospacedDigit())
            .fontWeight(.semibold)
            .foregroundStyle(Palette.ok)
            .fixedSize()
    }
}

/// A collection, opened from a movie's page: its movies and where each stands, the missing ones ticked, to add to
/// Radarr with the same settings, or to request through Seerr, together. A tap on a movie opens its own page.
struct CollectionView: View {
    @Environment(Connection.self) private var connection
    let collection: CollectionRef
    let close: () -> Void
    @State private var picks: CollectionPicks?
    @State private var error: String?
    /// An add's settings, for every movie ticked; none for a request.
    @State private var form: AddForm?
    @State private var formError: String?
    @State private var sending = Asking()

    /// `read`: its movies as the tile that opens it has them, until they are read again.
    init(collection: CollectionRef, read: MovieCollection? = nil, close: @escaping () -> Void) {
        self.collection = collection
        self.close = close
        _picks = State(initialValue: read.map { CollectionPicks($0) })
    }

    private var requests: Bool { connection.requestsThroughSeerr }
    private var picked: [SearchResult] { picks?.picked ?? [] }
    private var hasMissing: Bool { picks?.missing.isEmpty == false }
    private var needsSettings: Bool { !requests && hasMissing }
    private var canSend: Bool { !picked.isEmpty && !sending.isWaiting && (requests || form != nil) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                heading
                if let error {
                    MessageTile.failure(String(localized: "Can't read this page"), error)
                }
                if let titles = picks?.collection.titles {
                    GroupedSection {
                        ForEach(titles) { title in
                            CollectionRow(title: title, picked: picks?.isPicked(title) == true) { picks?.toggle(title) }
                        }
                    }
                    .disabled(sending.isWaiting)
                } else if error == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 24)
                }
                if needsSettings { settings.disabled(sending.isWaiting) }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.bottom, Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .safeAreaInset(edge: .bottom) {
            if hasMissing { sendButton }
        }
        .titleSheetBar(close: close)
        .failureAlert(sending)
        // Each time it shows: back from a movie's page, what was added there is there.
        .task(id: collection.id) { await load() }
        .task(id: needsSettings) { await loadSettings() }
    }

    private var heading: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(picks?.collection.name ?? collection.name)
                .font(QuaiFont.title)
                .tracking(-0.3)
                .foregroundStyle(Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            if let read = picks?.collection { CollectionCount(collection: read) }
        }
        .padding(.horizontal, 4)
    }

    @ViewBuilder private var settings: some View {
        if let form = Binding($form) {
            AddMonitorAndSearch(form: form)
            AddServiceSettings(form: form)
        } else if let formError {
            MessageTile.failure(String(localized: "Can't read \(Components.Schemas.TitleKind.movie.serviceName)"), formError)
        } else {
            ProgressView().frame(maxWidth: .infinity)
        }
    }

    private var sendButton: some View {
        Button(action: send) {
            if sending.isWaiting { ProgressView() } else { Text(sendLabel) }
        }
        .buttonStyle(PillButtonStyle(prominent: !sending.isWaiting))
        .disabled(!canSend)
        .opacity(canSend || sending.isWaiting ? 1 : 0.5)
        .padding(.horizontal, Metrics.gutter)
        .padding(.bottom, 8)
        .accessibilityIdentifier("send-collection")
    }

    private var sendLabel: String {
        if picked.isEmpty { return RequestButton.request.label(requests: requests) }
        return requests ? String(localized: "Request \(picked.count) movies") : String(localized: "Add \(picked.count) movies")
    }

    /// Each movie sent shows where it stands at once; one refused stays ticked, and the alert says why.
    private func send() {
        let movies = picked
        let choice = requests ? nil : form?.sent
        sending.run(failing: requests ? String(localized: "Couldn't request them") : String(localized: "Couldn't add them")) {
            try await connection.send(movies, adding: choice) { picks?.markSent($0, as: choice == nil ? .requested : .available) }
        }
    }

    private func load() async {
        do {
            let read = try await connection.collection(collection.id)
            if picks == nil { picks = CollectionPicks(read) } else { picks?.update(read) }
            error = nil
        } catch {
            // Read before: what it said stays.
            if picks == nil { self.error = error.message(replacing: self.error) }
        }
    }

    /// Radarr's profiles and folders, and what the movie last added there has: the same for every movie.
    private func loadSettings() async {
        guard needsSettings, form == nil, let movie = picks?.missing.first else { return }
        do {
            var form = AddForm(result: movie, requests: false, several: true)
            let choices = try await connection.addChoices(of: movie)
            form.read(choices)
            self.form = form
            formError = nil
        } catch {
            formError = error.message(replacing: formError)
        }
    }
}

/// A movie of a collection: its poster, its rating and year, where it stands; a tick at its end while it is missing.
private struct CollectionRow: View {
    let title: SearchResult
    let picked: Bool
    let toggle: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            NavigationLink(value: DiscoverPage.title(title)) {
                HStack(spacing: 12) {
                    SearchResultPoster(result: title)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(title.title)
                            .font(QuaiFont.bodyEmphasized)
                            .foregroundStyle(Palette.primaryText)
                            .multilineTextAlignment(.leading)
                        Text(title.cardLine)
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.secondaryText)
                        if let badge = title.state.badge {
                            Text(badge.text)
                                .font(QuaiFont.caption)
                                .fontWeight(.semibold)
                                .foregroundStyle(badge.color)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, 14)
                .padding(.vertical, 10)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            if title.state == .requestable {
                Button(action: toggle) {
                    TickCircle(on: picked)
                        .frame(width: 54, height: 78)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(title.title)
                .accessibilityAddTraits(picked ? [.isSelected] : [])
            }
        }
    }
}
