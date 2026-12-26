import SwiftUI

/// What the iPhone chose for a title: a series' seasons or its next ones, and for an add (GLOSSARY: Add)
/// Monitor, Search, and the profile and folder in Radarr or Sonarr, nil to keep those of the title last added, with its
/// tags and a new series' type.
struct AddChoice: Equatable {
    /// A series added for its next seasons (GLOSSARY: Next seasons), an add of its own: neither Monitor, Search
    /// nor a season is chosen with it.
    var nextSeasons = false
    /// Monitored by Radarr or Sonarr, else in it and nothing more.
    var monitor = true
    /// What is searched at once: Radarr's or Sonarr's own search, the iPhone's pick (Interactive search), nothing.
    var search: Components.Schemas.AddSearch = .now
    var seasons: [Int] = []
    var qualityProfileId: Int?
    var rootFolderPath: String?
    /// A new series' type; nil for a movie, and with a Quai Home older than it.
    var seriesType: Components.Schemas.SeriesType?
    /// All its tags; nil to keep those of the title last added (a Quai Home older than the choice).
    var tags: [Int]?

    /// Neither monitored nor searched: in Radarr or Sonarr, and nothing more.
    var asksNothing: Bool { !monitor && search == .none }

    /// What an add sends, as the sheet settled it (`AddForm.sent`: its seasons only when they are chosen).
    /// `mode` and `interactiveSearch` say the same to a Quai Home from before Monitor and Search, which the
    /// sheet offers only what it can do (`AddForm.searches`).
    func body(for result: SearchResult) -> Components.Schemas.AddTitle {
        .init(
            kind: result.kind,
            tmdbId: result.tmdbId,
            tvdbId: result.tvdbId,
            mode: nextSeasons ? .nextSeasons : asksNothing ? .later : .now,
            monitor: nextSeasons ? nil : monitor,
            search: nextSeasons ? nil : search,
            seasons: result.kind == .series && !seasons.isEmpty ? seasons : nil,
            interactiveSearch: !nextSeasons && search == .interactive ? true : nil,
            qualityProfileId: qualityProfileId,
            rootFolderPath: rootFolderPath,
            seriesType: seriesType,
            tags: tags
        )
    }

    /// What the app says once the title is added: "Added" or "Following", and where it stands in its service.
    func said(of title: String, in service: String) -> (title: String, notice: String) {
        if nextSeasons { return (String(localized: "Following"), String(localized: "\(title)'s next seasons download as they air.")) }
        let added = String(localized: "Added")
        switch search {
        case .interactive: return (added, String(localized: "\(title) is in \(service), its release to pick."))
        case .now: return (added, String(localized: "\(service) is looking for \(title)."))
        case .none: return (added, monitor ? String(localized: "\(title) is in \(service), monitored.") : String(localized: "\(title) is in \(service), not monitored."))
        }
    }
}

/// What adding or requesting a title came to, for the screen that asked to show.
struct AddOutcome {
    let result: SearchResult
    /// Where it stands now, until the next search reads it again.
    let state: TitleState
    /// "Added", "Requested".
    let title: String
    let notice: String
    /// Added for an interactive search: its title in the library, to pick its release at once.
    var opens: LibraryItem?
    /// A series' seasons added for it.
    var seasons: [Int] = []

    /// The interactive search to open at once: the movie's, or the season's when one was chosen ("series:9:s2",
    /// "Severance · S02"). Nil for several seasons: the title's page lists them, each with its own.
    var picks: (id: String, title: String)? {
        guard let item = opens else { return nil }
        if item.kind == .movie { return (item.id, item.title) }
        guard seasons.count == 1, let season = seasons.first else { return nil }
        return ("\(item.id):s\(season)", "\(item.title) · " + String(format: "S%02d", season))
    }
}

extension View {
    /// Adds the title set in `adding`: straight to Radarr or Sonarr (GLOSSARY: Add), or through Seerr
    /// when this iPhone requests as someone (Settings → Add or request), a movie then at once.
    /// `working` holds its id meanwhile. A change of `closing` closes its sheet, unanswered.
    func addFlow(
        _ adding: Binding<SearchResult?>,
        working: Binding<String?> = .constant(nil),
        closing: Int = 0,
        done: @escaping @MainActor (AddOutcome) -> Void
    ) -> some View {
        modifier(AddFlow(adding: adding, working: working, closing: closing, done: done))
    }
}

private struct AddFlow: ViewModifier {
    @Environment(Connection.self) private var connection
    @Binding var adding: SearchResult?
    @Binding var working: String?
    let closing: Int
    let done: @MainActor (AddOutcome) -> Void
    /// The title whose add (or request) sheet is open.
    @State private var asking: SearchResult?
    @State private var sending = Asking()

    private var requests: Bool { connection.requestsThroughSeerr }

    func body(content: Content) -> some View {
        content
            .onChange(of: adding) { _, result in
                guard let result else { return }
                adding = nil
                if requests, result.kind == .movie {
                    send(result, AddChoice())
                } else {
                    asking = result
                }
            }
            // The sheet is this flow's own: whoever set `adding` can't take it back by clearing it.
            .onChange(of: closing) { asking = nil }
            .sheet(item: $asking) { result in
                AddSheet(result: result, requests: requests) { choice in send(result, choice) }
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .failureAlert(sending)
    }

    private func send(_ result: SearchResult, _ choice: AddChoice) {
        working = result.id
        sending.run(failing: requests ? String(localized: "Couldn't request it") : String(localized: "Couldn't add it")) {
            try await requests ? request(result, choice) : add(result, choice)
        } then: { done($0) } ended: { working = nil }
    }

    private func request(_ result: SearchResult, _ choice: AddChoice) async throws -> AddOutcome {
        let created = try await connection.request(result, seasons: choice.seasons)
        await connection.loadLibrary()
        let notice = created.status == .approved
            ? String(localized: "\(result.title) is on its way.")
            : String(localized: "\(result.title) waits for approval in Seerr.")
        return AddOutcome(result: result, state: .requested, title: String(localized: "Requested"), notice: notice)
    }

    /// In the library once added: a series partly, its seasons left out still to add.
    private func add(_ result: SearchResult, _ choice: AddChoice) async throws -> AddOutcome {
        let id = try await connection.add(result, choice: choice)
        let service = result.kind.serviceName
        let state: TitleState = result.kind == .series ? .partial : .available
        let (title, notice) = choice.said(of: result.title, in: service)
        guard !choice.nextSeasons, choice.search == .interactive else {
            return AddOutcome(result: result, state: state, title: title, notice: notice)
        }
        return AddOutcome(
            result: result, state: state, title: title, notice: notice,
            opens: connection.library?.items.first { $0.id == id }, seasons: choice.seasons
        )
    }
}
