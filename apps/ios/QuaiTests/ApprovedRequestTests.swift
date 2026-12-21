import Foundation
import Testing
@testable import Quai

/// A request approved in Requests opens its title's page once Radarr or Sonarr has the title.
struct ApprovedRequestTests {
    private func library(_ json: String) throws -> Components.Schemas.Library {
        try JSONDecoder().decode(Components.Schemas.Library.self, from: Data(json.utf8))
    }

    private func request(_ kind: Components.Schemas.TitleKind, tmdbId: Int?) -> MediaRequest {
        MediaRequest(id: 1, kind: kind, tmdbId: tmdbId, title: "Hershey", requester: "Julie", seasons: [], is4k: false)
    }

    private let home = #"""
    {"items":[
      {"id":"movie:228","kind":"movie","title":"Hershey","tmdbId":1461490,"status":"wanted","sizeBytes":0},
      {"id":"series:7","kind":"series","title":"Same id","tmdbId":1461490,"status":"wanted","sizeBytes":0}
    ],"unavailable":[]}
    """#

    @Test func findsItsTitleByKindAndTmdbId() throws {
        let library = try library(home)
        #expect(request(.movie, tmdbId: 1_461_490).title(in: library)?.id == "movie:228")
        #expect(request(.series, tmdbId: 1_461_490).title(in: library)?.id == "series:7")
    }

    /// Seerr adds the title a moment after the approval: until then, nothing to open.
    @Test func hasNoTitleBeforeSeerrSentIt() throws {
        #expect(try request(.movie, tmdbId: 2).title(in: library(home)) == nil)
        #expect(try request(.movie, tmdbId: 2).title(in: library(#"{"items":[],"unavailable":[]}"#)) == nil)
        #expect(request(.movie, tmdbId: 1_461_490).title(in: nil) == nil)
    }

    /// A request Seerr gave no TMDB id for matches no title, not even one without an id.
    @Test func aRequestWithoutTmdbIdHasNoTitle() throws {
        let library = try library(#"{"items":[{"id":"movie:9","kind":"movie","title":"No id","status":"wanted","sizeBytes":0}],"unavailable":[]}"#)
        #expect(request(.movie, tmdbId: nil).title(in: library) == nil)
    }

    @Test func saysWhichServiceHasNotGotItYet() {
        #expect(request(.movie, tmdbId: 1).notInLibraryYet == "Seerr hasn't sent Hershey to Radarr yet. Try again in a moment.")
        #expect(request(.series, tmdbId: 1).notInLibraryYet == "Seerr hasn't sent Hershey to Sonarr yet. Try again in a moment.")
    }
}
