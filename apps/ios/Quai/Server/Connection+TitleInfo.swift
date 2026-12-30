import Foundation
import OpenAPIRuntime

// What Seerr says of a title (GLOSSARY: title info), of a person and of a collection.
extension Connection {
    /// The TMDB id to read a library title's title info with: nil when Quai Home doesn't reach Seerr, or
    /// Radarr or Sonarr doesn't know it.
    func titleInfoId(of item: Components.Schemas.LibraryItem) -> Int? {
        guard reaches(.seerr), let tmdbId = item.tmdbId, tmdbId > 0 else { return nil }
        return tmdbId
    }

    /// What Seerr says of a title (GLOSSARY: title info), with where it streams in the iPhone's region.
    func titleInfo(_ kind: Components.Schemas.TitleKind, tmdbId: Int) async throws -> Components.Schemas.TitleInfo {
        try await reading {
            try await $0.getTitleInfo(
                path: .init(kind: kind, tmdbId: String(tmdbId)),
                query: .init(region: WhereToWatch.region)
            ).ok.body.json
        }
    }

    /// A person's page and filmography.
    func person(_ id: Int) async throws -> Components.Schemas.Person {
        try await reading { try await $0.getPerson(path: .init(id: String(id))).ok.body.json }
    }

    /// A collection's movies, and where each stands.
    func collection(_ id: Int) async throws -> Components.Schemas.MovieCollection {
        try await reading { try await $0.getCollection(path: .init(id: String(id))).ok.body.json }
    }
}
