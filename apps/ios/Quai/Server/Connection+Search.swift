import Foundation
import OpenAPIRuntime

// Search (GLOSSARY), and adding or requesting what it finds.
extension Connection {
    /// The movies and series Radarr and Sonarr find for this text (GLOSSARY: Search).
    func search(_ query: String) async throws -> Components.Schemas.SearchResults {
        try await reading { try await $0.searchTitles(query: .init(query: query)).ok.body.json }
    }

    /// A series' seasons as Seerr lists them, and where each stands, to request some.
    func seasons(of result: Components.Schemas.SearchResult) async throws -> [Components.Schemas.SeasonChoice] {
        let tmdbId = try seerrId(of: result)
        return try await reading { try await $0.listSeasons(path: .init(tmdbId: String(tmdbId))).ok.body.json }.seasons
    }

    /// What adding a title offers: Radarr's or Sonarr's profiles and folders, those it'd be added
    /// with, and a series' seasons as Sonarr lists them.
    func addChoices(of result: Components.Schemas.SearchResult) async throws -> Components.Schemas.AddChoices {
        try await reading {
            try await $0.addChoices(query: .init(
                kind: result.kind,
                tmdbId: result.tmdbId.map(String.init),
                tvdbId: result.tvdbId.map(String.init)
            )).ok.body.json
        }
    }

    /// The TMDB id Seerr names a title by: a series Sonarr links to none can't be requested.
    private func seerrId(of result: Components.Schemas.SearchResult) throws -> Int {
        guard let tmdbId = result.tmdbId else { throw ConnectionError.refused("Seerr can't name \(result.title): add it instead.") }
        return tmdbId
    }

    /// Requests a movie, or these seasons of a series, as the Seerr user chosen in Settings.
    func request(_ result: Components.Schemas.SearchResult, seasons: [Int] = []) async throws -> Components.Schemas.RequestCreated {
        let tmdbId = try seerrId(of: result)
        let body = Components.Schemas.CreateRequest(kind: result.kind, tmdbId: tmdbId, seasons: result.kind == .series ? seasons : nil)
        let created = try await requiredClient().createRequest(body: .json(body)).ok.body.json
        // A request left waiting shows in the Home's requests count.
        if created.status == .pending { await loadRequests() }
        return created
    }

    /// Adds a title to Radarr or Sonarr: a movie, a series' seasons, with Monitor and Search as chosen, or a
    /// series for its next seasons; with the profile and folder chosen, else those of the title last added.
    /// `mode` and `interactiveSearch` say the same to a Quai Home from before Monitor and Search, which the
    /// sheet offers only what it can do (`AddForm.searches`).
    /// Its library id, to open its page.
    func add(_ result: Components.Schemas.SearchResult, choice: AddChoice) async throws -> String {
        let nextSeasons = choice.mode == .nextSeasons
        let neither = !choice.monitor && choice.search == .none
        let body = Components.Schemas.AddTitle(
            kind: result.kind,
            tmdbId: result.tmdbId,
            tvdbId: result.tvdbId,
            mode: nextSeasons ? .nextSeasons : neither ? .later : .now,
            monitor: nextSeasons ? nil : choice.monitor,
            search: nextSeasons ? nil : choice.search,
            seasons: result.kind == .series && !nextSeasons && !neither ? choice.seasons : nil,
            interactiveSearch: !nextSeasons && choice.search == .interactive ? true : nil,
            qualityProfileId: choice.qualityProfileId,
            rootFolderPath: choice.rootFolderPath
        )
        let added = try await requiredClient().addTitle(body: .json(body)).ok.body.json
        await loadLibrary()
        return added.id
    }
}
