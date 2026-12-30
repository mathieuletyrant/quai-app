import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// A movie's collection: what its tile shows, and what its screen sends.
struct CollectionTests {
    private func movie(_ id: Int, _ state: TitleState = .requestable) -> SearchResult {
        SearchResult(kind: .movie, tmdbId: id, title: "Movie \(id)", state: state)
    }

    private func collection(_ titles: [SearchResult]) -> MovieCollection {
        MovieCollection(id: 9100, name: "Open Movies Collection", titles: titles)
    }

    private func shown(_ count: Int, around open: Int?) -> [Int?] {
        collection((1...count).map { movie($0) }).around(open).titles.map(\.tmdbId)
    }

    @Test func countsTheMoviesInTheLibraryAlone() {
        #expect(collection([movie(1, .available), movie(2, .requested), movie(3), movie(4, .available)]).have == 2)
        #expect(collection([]).have == 0)
    }

    @Test func aTileShowsEveryMovieUpToFive() {
        #expect(shown(5, around: 5) == [1, 2, 3, 4, 5])
        #expect(collection((1...5).map { movie($0) }).around(5).more == 0)
        #expect(shown(2, around: nil) == [1, 2])
        #expect(collection([]).around(1).titles.isEmpty)
    }

    /// Four posters, and how many more there are: the open movie is always among them.
    @Test func aLongCollectionShowsTheMoviesAroundTheOpenOne() {
        #expect(shown(24, around: 1) == [1, 2, 3, 4])
        #expect(shown(24, around: 10) == [9, 10, 11, 12])
        #expect(shown(24, around: 24) == [21, 22, 23, 24])
        #expect(shown(24, around: nil) == [1, 2, 3, 4])
        #expect(shown(6, around: 99) == [1, 2, 3, 4])
        #expect(collection((1...24).map { movie($0) }).around(10).more == 20)
    }

    @Test func everyMissingMovieIsTickedAtFirst() {
        var picks = CollectionPicks(collection([movie(1, .available), movie(2), movie(3, .requested), movie(4)]))
        #expect(picks.picked.map(\.tmdbId) == [2, 4])
        picks.toggle(movie(2))
        #expect(picks.picked.map(\.tmdbId) == [4])
        #expect(picks.missing.map(\.tmdbId) == [2, 4])
        // Read again: what was left out stays so, what is there since is no longer missing.
        picks.update(collection([movie(1, .available), movie(2), movie(4, .available), movie(5)]))
        #expect(picks.picked.map(\.tmdbId) == [5])
        picks.toggle(movie(2))
        #expect(picks.picked.map(\.tmdbId) == [2, 5])
    }

    /// Sent, a movie shows where it stands before the collection says so; one refused stays ticked.
    @Test func aMovieSentIsNoLongerMissing() {
        var picks = CollectionPicks(collection([movie(1), movie(2)]))
        picks.markSent(movie(1), as: .requested)
        #expect(picks.collection.titles.map(\.state) == [.requested, .requestable])
        #expect(picks.picked.map(\.tmdbId) == [2])
        picks.update(collection([movie(1), movie(2)]))
        #expect(picks.collection.titles.map(\.state) == [.requested, .requestable])
        // The collection's own word wins once it has one.
        picks.update(collection([movie(1, .available), movie(2)]))
        #expect(picks.collection.titles.map(\.state) == [.available, .requestable])
    }

    @Test func nothingIsMissingFromACollectionAllThere() {
        #expect(CollectionPicks(collection([movie(1, .available), movie(2, .requested)])).missing.isEmpty)
    }
}

/// The missing movies of a collection sent one after the other.
@MainActor struct CollectionSendTests {
    /// Refuses the sends numbered in `refusals`, takes the others.
    private final class Home: ClientTransport, @unchecked Sendable {
        var refusals: [Int: (status: HTTPResponse.Status, body: String)] = [:]
        var sends: [String] = []

        func send(_: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            let json: HTTPFields = [.contentType: "application/json"]
            guard operationID == "createRequest" || operationID == "addTitle" else {
                return (HTTPResponse(status: .badGateway, headerFields: json), HTTPBody("{}"))
            }
            sends.append(operationID)
            if let refusal = refusals[sends.count] {
                return (HTTPResponse(status: refusal.status, headerFields: json), HTTPBody(refusal.body))
            }
            let answer = operationID == "addTitle" ? #"{"id":"movie:1"}"# : #"{"status":"approved"}"#
            return (HTTPResponse(status: .ok, headerFields: json), HTTPBody(answer))
        }
    }

    private let home = Home()
    private let movies = (1...3).map { (id: Int) in SearchResult(kind: .movie, tmdbId: id, title: "Movie \(id)", state: .requestable) }

    private func paired() -> Connection {
        let session = ServerSession(token: "julie", urls: [URL(string: "http://quai")!])
        let client = Client(serverURL: session.urls[0], transport: home, middlewares: [QuaiErrorsMiddleware()])
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        return Connection(session: session, client: client, lastReadRoot: root)
    }

    @Test func requestsOrAddsEachMovieAsAsked() async throws {
        var done: [Int?] = []
        try await paired().send(movies, adding: nil) { done.append($0.tmdbId) }
        #expect(home.sends == ["createRequest", "createRequest", "createRequest"])
        #expect(done == [1, 2, 3])
        home.sends = []
        try await paired().send(movies, adding: AddChoice()) { _ in }
        #expect(home.sends == ["addTitle", "addTitle", "addTitle"])
    }

    @Test func oneRefusedDoesNotStopTheOthersAndSaysWhy() async {
        home.refusals = [2: (.badGateway, #"{"_tag":"RequestFailed","message":"Quota reached"}"#)]
        var done: [Int?] = []
        await #expect(throws: ConnectionError.refused("Movie 2 · Quota reached")) {
            try await paired().send(movies, adding: nil) { done.append($0.tmdbId) }
        }
        #expect(done == [1, 3])
    }

    /// The home gone after a refusal: the others aren't tried, and what was refused before is still said.
    @Test func theHomeGoneStopsThere() async throws {
        home.refusals = [
            1: (.badGateway, #"{"_tag":"RequestFailed","message":"Quota reached"}"#),
            2: (.serviceUnavailable, #"{"_tag":"HomeOffline"}"#),
        ]
        var done: [Int?] = []
        let offline = try #require(ConnectionError.homeOffline.errorDescription)
        await #expect(throws: ConnectionError.refused("Movie 1 · Quota reached\nMovie 2 · \(offline)")) {
            try await paired().send(movies, adding: nil) { done.append($0.tmdbId) }
        }
        #expect(home.sends.count == 2)
        #expect(done.isEmpty)
    }
}

/// The Collections tile (GLOSSARY: Collection).
struct CollectionsTileTests {
    private func collection(_ id: Int, backdrop: String? = nil, poster: String? = nil) -> IncompleteCollection {
        .init(id: id, name: "Collection \(id)", have: 1, total: 3, missing: "Movie", isNew: false, backdropUrl: backdrop, posterUrl: poster)
    }

    @Test func aLargeTileHasTwoAndAnExtraLargeOneFour() {
        let five = (1...5).map { collection($0) }
        #expect(CollectionsTile.lines(of: five, size: .large).map { $0.map(\.id) } == [[1, 2]])
        #expect(CollectionsTile.lines(of: five, size: .extraLarge).map { $0.map(\.id) } == [[1, 2], [3, 4]])
        #expect(CollectionsTile.lines(of: Array(five.prefix(3)), size: .extraLarge).map { $0.map(\.id) } == [[1, 2], [3]])
        #expect(CollectionsTile.lines(of: [], size: .large).isEmpty)
    }

    @Test func itShowsTheWidePictureElseThePoster() {
        let wide = "https://image.tmdb.org/t/p/w342/wide.jpg", poster = "https://image.tmdb.org/t/p/w342/poster.jpg"
        #expect(collection(1, backdrop: wide, poster: poster).picture?.absoluteString == "https://image.tmdb.org/t/p/w500/wide.jpg")
        #expect(collection(1, poster: poster).picture?.absoluteString == "https://image.tmdb.org/t/p/w500/poster.jpg")
        #expect(collection(1).picture == nil)
    }

    @Test func itIsInTheGalleryAndOnNoHomeUntilAdded() {
        #expect(!HomeTile.kinds.contains(.collections))
        #expect(!HomeLayout.standard.isOn(.collections))
        #expect(HomeTile(rawValue: "collections") == .collections)
        #expect(HomeTile.collections.sizes == TileSize.allCases)
        let added = HomeLayout.standard.adding(.collections, size: .extraLarge, toBoard: 0)
        #expect(added.isOn(.collections, size: .extraLarge))
        #expect(added.hiding(.collections) == .standard)
    }
}
