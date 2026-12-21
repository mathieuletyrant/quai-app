import Foundation
import Testing
@testable import Quai

/// What the add sheet offers and sends: an add straight to Radarr or Sonarr, or a request through Seerr.
struct AddFormTests {
    private let station = SearchResult(kind: .series, tmdbId: 90_228, tvdbId: 422_712, title: "The Quiet Station", state: .requestable)
    private let sintel = SearchResult(kind: .movie, tmdbId: 45_745, title: "Sintel", state: .requestable)

    private func choices(seasons: [SeasonChoice] = [], interactiveSearch: Bool? = nil) -> Components.Schemas.AddChoices {
        .init(
            profiles: [.init(id: 4, name: "HD-1080p"), .init(id: 6, name: "Ultra-HD")],
            folders: ["/tv", "/tv-kids"],
            qualityProfileId: 4,
            rootFolderPath: "/tv",
            seasons: seasons,
            interactiveSearch: interactiveSearch
        )
    }

    /// Added for an interactive search, its releases open at once: the movie's, the one season's. Several seasons,
    /// or a title the library doesn't hold yet: nothing to open on.
    @Test func anInteractiveAddOpensItsReleases() throws {
        func item(_ json: String) throws -> LibraryItem { try JSONDecoder().decode(LibraryItem.self, from: Data(json.utf8)) }
        let movie = try item(#"{"id":"movie:48","kind":"movie","title":"Sintel","status":"wanted","sizeBytes":0}"#)
        let series = try item(#"{"id":"series:9","kind":"series","title":"The Quiet Station","status":"wanted","sizeBytes":0}"#)
        func outcome(_ result: SearchResult, _ opens: LibraryItem?, seasons: [Int] = []) -> AddOutcome {
            AddOutcome(result: result, state: .available, title: "Added", notice: "", opens: opens, seasons: seasons)
        }
        #expect(outcome(sintel, movie).picks?.id == "movie:48")
        #expect(outcome(sintel, movie).picks?.title == "Sintel")
        #expect(outcome(station, series, seasons: [2]).picks?.id == "series:9:s2")
        #expect(outcome(station, series, seasons: [2]).picks?.title == "The Quiet Station · S02")
        #expect(outcome(station, series, seasons: [1, 2]).picks == nil)
        #expect(outcome(station, series).picks == nil)
        #expect(outcome(sintel, nil).picks == nil)
    }

    /// Added now, the release is Radarr's to pick, or the iPhone's: an interactive search.
    @Test func anAddNowChoosesWhoPicksTheRelease() {
        var form = AddForm(result: sintel, requests: false)
        #expect(!form.choosesSearch)
        form.read(choices(interactiveSearch: true))
        #expect(form.choosesSearch)
        #expect(form.sent.search == .now)
        form.choice.search = .interactive
        #expect(form.sent.search == .interactive)
        #expect(AddSearch.interactive.label == "Interactive search")
    }

    /// Later, or a series' next seasons, search nothing: the choice goes, and isn't sent.
    @Test func onlyAnAddNowIsForAnInteractiveSearch() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: threeSeasons, interactiveSearch: true))
        form.choice.search = .interactive
        for mode in [Components.Schemas.AddMode.later, .nextSeasons] {
            form.choice.mode = mode
            #expect(!form.choosesSearch)
            #expect(form.sent.search == .now)
        }
        form.choice.mode = .now
        #expect(form.sent.search == .interactive)
        #expect(form.sent.seasons == [2])
    }

    /// A Quai Home from before would search all the same: it isn't offered. Nor through Seerr.
    @Test func anOlderHomeOrARequestOffersNoInteractiveSearch() {
        var older = AddForm(result: sintel, requests: false)
        older.read(choices())
        older.choice.search = .interactive
        #expect(!older.choosesSearch)
        #expect(older.sent.search == .now)
        var request = AddForm(result: station, requests: true)
        request.read(seasons: threeSeasons)
        #expect(!request.choosesSearch)
    }

    private let threeSeasons: [SeasonChoice] = [
        .init(number: 1, episodes: 8, state: .available),
        .init(number: 2, episodes: 8, state: .requestable),
        .init(number: 3, state: .requestable),
    ]

    @Test func aNewSeriesIsAddedNowNextSeasonsOrLater() {
        var form = AddForm(result: station, requests: false)
        #expect(form.modes == [.now, .nextSeasons, .later])
        #expect(form.action == "Add to Sonarr")
        #expect(!form.canSend)
        form.read(choices(seasons: threeSeasons))
        #expect(form.choice == AddChoice(mode: .now, seasons: [2], qualityProfileId: 4, rootFolderPath: "/tv"))
        #expect(form.canSend)
        #expect(form.profileName(6) == "Ultra-HD")
    }

    /// Sonarr has it: no Later, no profile or folder, "Add".
    @Test func aSeriesSonarrHasGetsMoreSeasons() {
        let held = SearchResult(kind: .series, tvdbId: 1, title: "Harbor Lights", state: .partial)
        let form = AddForm(result: held, requests: false)
        #expect(form.modes == [.now, .nextSeasons])
        #expect(!form.isNew)
        #expect(form.action == "Add")
    }

    /// Sonarr's season is monitored, whatever is on disk; Seerr's is in the library.
    @Test func aSeasonSaysWhereItStandsInItsService() {
        #expect(threeSeasons.map { $0.stateLabel(requesting: false) } == ["Monitored", "8 episodes", ""])
        #expect(threeSeasons.map { $0.stateLabel(requesting: true) } == ["In library", "8 episodes", ""])
        let onDisk = SeasonChoice(number: 4, state: .partial)
        #expect(onDisk.stateLabel(requesting: false) == "Partly in library")
    }

    @Test func aMovieIsAddedNowOrLaterWithoutSeasons() {
        var form = AddForm(result: sintel, requests: false)
        form.read(choices())
        #expect(form.modes == [.now, .later])
        #expect(!form.choosesSeasons)
        #expect(form.canSend)
        #expect(form.action == "Add to Radarr")
    }

    /// Through Seerr: its seasons, now only, no profile or folder.
    @Test func aRequestTakesSeerrsSeasonsNowOnly() {
        var form = AddForm(result: station, requests: true)
        #expect(form.modes == [.now])
        form.read(seasons: threeSeasons)
        #expect(form.isLoaded)
        #expect(form.action == "Request")
        #expect(form.sent == AddChoice(mode: .now, seasons: [2]))
    }

    @Test func allTakesEverySeasonFreeThenBackToOne() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: threeSeasons))
        #expect(form.allLabel == "All")
        form.toggleAll()
        #expect(form.choice.seasons == [2, 3])
        #expect(form.allLabel == "Only one")
        form.toggleAll()
        #expect(form.choice.seasons == [2])
    }

    /// One season free: nothing to choose all of.
    @Test func allNeedsTwoSeasonsFree() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: [.init(number: 1, state: .available), .init(number: 2, state: .requestable)]))
        #expect(!form.canChooseAll)
    }

    @Test func noSeasonChosenSendsNothing() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: threeSeasons))
        form.choose(2, false)
        #expect(!form.canSend)
        form.choose(3, true)
        form.choose(2, true)
        #expect(form.choice.seasons == [2, 3])
        #expect(form.isChosen(3))
    }

    /// Next seasons or later: the seasons chosen aren't sent.
    @Test func onlyNowSendsTheSeasons() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: threeSeasons))
        form.choice.mode = .nextSeasons
        #expect(form.canSend)
        #expect(form.sent.seasons.isEmpty)
        #expect(form.sent.qualityProfileId == 4)
    }

    /// Every season in or asked for: nothing chosen, Now can't send, Next seasons can.
    @Test func aSeriesWithNothingLeftCanStillFollowItsNextSeasons() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: [.init(number: 1, state: .available)]))
        #expect(form.choice.seasons.isEmpty)
        #expect(!form.canSend)
        form.choice.mode = .nextSeasons
        #expect(form.canSend)
    }
}
