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
        guard let tmdbId = result.tmdbId else { throw ConnectionError.refused(String(localized: "Seerr can't name \(result.title): add it instead.")) }
        return tmdbId
    }

    /// Requests a movie, or these seasons of a series, as the Seerr user chosen in Settings.
    func request(_ result: Components.Schemas.SearchResult, seasons: [Int] = []) async throws -> Components.Schemas.RequestCreated {
        let created = try await create(result, seasons: seasons)
        // A request left waiting shows in the Home's requests count.
        if created.status == .pending { await loadRequests() }
        return created
    }

    private func create(_ result: Components.Schemas.SearchResult, seasons: [Int]) async throws -> Components.Schemas.RequestCreated {
        let tmdbId = try seerrId(of: result)
        let body = Components.Schemas.CreateRequest(kind: result.kind, tmdbId: tmdbId, seasons: result.kind == .series ? seasons : nil)
        return try await requiredClient().createRequest(body: .json(body)).ok.body.json
    }

    /// Adds a title to Radarr or Sonarr: a movie, a series' seasons, with Monitor and Search as chosen, or a
    /// series for its next seasons; with the profile and folder chosen, else those of the title last added.
    /// Its library id, to open its page.
    func add(_ result: Components.Schemas.SearchResult, choice: AddChoice) async throws -> String {
        let added = try await requiredClient().addTitle(body: .json(choice.body(for: result))).ok.body.json
        await loadLibrary()
        return added.id
    }

    /// Sends movies one after the other: added to Radarr as chosen, or requested through Seerr (`choice` nil). `done`
    /// says each one that went. One refused doesn't stop the others: what was refused, and why, is thrown at the
    /// end. The server gone stops there.
    func send(
        _ movies: [Components.Schemas.SearchResult], adding choice: AddChoice?,
        done: @MainActor (Components.Schemas.SearchResult) -> Void
    ) async throws {
        var refused: [String] = []
        var stopped: (any Error)?
        for movie in movies {
            do {
                if let choice {
                    _ = try await requiredClient().addTitle(body: .json(choice.body(for: movie))).ok
                } else {
                    _ = try await create(movie, seasons: [])
                }
                done(movie)
            } catch where error.isCancellation || error.isConnectionFailure {
                stopped = error
                break
            } catch {
                refused.append("\(movie.title) · \(error.quaiMessage)")
            }
        }
        // Read once, behind: the movies already say where they stand.
        Task {
            async let library: Void = loadLibrary()
            async let requests: Void = loadRequests()
            _ = await (library, requests)
        }
        if let stopped { throw stopped }
        if !refused.isEmpty { throw ConnectionError.refused(refused.joined(separator: "\n")) }
    }
}
