import Foundation
import Testing
@testable import Quai

/// What the add sheet offers and sends: an add straight to Radarr or Sonarr, or a request through Seerr.
struct AddFormTests {
    private let station = SearchResult(kind: .series, tmdbId: 90_228, tvdbId: 422_712, title: "The Quiet Station", state: .requestable)
    private let sintel = SearchResult(kind: .movie, tmdbId: 45_745, title: "Sintel", state: .requestable)

    private func choices(
        seasons: [SeasonChoice] = [], interactiveSearch: Bool? = true, monitor: Bool? = true,
        seriesType: Components.Schemas.SeriesType? = nil, tagIds: [Int]? = nil
    ) -> Components.Schemas.AddChoices {
        .init(
            profiles: [.init(id: 4, name: "HD-1080p"), .init(id: 6, name: "Ultra-HD")],
            folders: ["/tv", "/tv-kids"],
            qualityProfileId: 4,
            rootFolderPath: "/tv",
            seasons: seasons,
            interactiveSearch: interactiveSearch,
            monitor: monitor,
            seriesType: seriesType,
            tags: tagIds.map { _ in [.init(id: 1, label: "fr"), .init(id: 2, label: "kids")] },
            tagIds: tagIds
        )
    }

    /// A series' type as Sonarr would add it and the tags of the title last added, at first; then as chosen.
    @Test func aSeriesTypeAndTagsAreSentAsChosen() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seriesType: .standard, tagIds: [2]))
        #expect(form.sent.body(for: station).seriesType == .standard)
        #expect(form.sent.body(for: station).tags == [2])
        form.choice.seriesType = .anime
        form.choice.tags = []
        #expect(form.sent.body(for: station).seriesType == .anime)
        #expect(form.sent.body(for: station).tags == [])
    }

    /// A Quai Home older than them offers neither: nothing is sent, the title last added's tags are kept.
    @Test func anOlderQuaiHomeIsSentNeitherTypeNorTags() {
        var form = AddForm(result: station, requests: false)
        form.read(choices())
        #expect(form.sent.body(for: station).seriesType == nil)
        #expect(form.sent.body(for: station).tags == nil)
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

    /// Two settings apart: Monitor on and Search now at first; monitored, every search.
    @Test func anAddIsMonitoredAndSearchedNowAtFirst() {
        var form = AddForm(result: sintel, requests: false)
        form.read(choices())
        #expect(form.choosesSettings)
        #expect(form.monitor)
        #expect(form.sent.search == .now)
        #expect(form.searches == [.now, .interactive, .none])
        #expect(form.searches.map(\.label) == ["Search now", "Interactive search", "None"])
        form.choice.search = .none
        #expect(form.sent.monitor)
        #expect(form.sent.search == Components.Schemas.AddSearch.none)
        #expect(form.canSend)
    }

    /// Radarr searches nothing it doesn't monitor: Monitor off, no Search now. The release can still be picked.
    @Test func aMovieNotMonitoredHasItsReleasePickedOrNothing() {
        var form = AddForm(result: sintel, requests: false)
        form.read(choices())
        form.monitor = false
        #expect(form.searches == [.interactive, .none])
        #expect(form.choice.search == .interactive)
        #expect(form.sent == AddChoice(monitor: false, search: .interactive, qualityProfileId: 4, rootFolderPath: "/tv"))
        // Back on: the search chosen stays, it is still offered.
        form.monitor = true
        #expect(form.choice.search == .interactive)
        form.choice.search = .none
        form.monitor = false
        #expect(form.choice.search == Components.Schemas.AddSearch.none)
    }

    /// Sonarr's releases are for the seasons it monitors: Monitor off, None alone, and no season to choose.
    @Test func aSeriesNotMonitoredSearchesNothing() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: threeSeasons))
        #expect(form.choosesSeasons)
        form.monitor = false
        #expect(form.searches == [.none])
        #expect(!form.choosesSeasons)
        #expect(form.canSend)
        #expect(form.sent.seasons.isEmpty)
        form.monitor = true
        form.choice.search = .none
        #expect(form.choosesSeasons)
        #expect(form.sent.seasons == [2])
    }

    /// A series' next seasons have neither setting; what was chosen isn't sent.
    @Test func nextSeasonsHaveNoMonitorNorSearch() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: threeSeasons))
        form.monitor = false
        form.choice.nextSeasons = true
        #expect(!form.choosesSettings)
        #expect(form.sent.monitor)
        #expect(form.sent.search == .now)
        form.choice.nextSeasons = false
        #expect(!form.sent.monitor)
    }

    /// A Quai Home from before Monitor and Search adds monitored and searched (its release to pick, from 3.46),
    /// or neither: only those are offered. A request has neither setting.
    @Test func anOlderHomeOffersOnlyWhatItCanDo() {
        var older = AddForm(result: sintel, requests: false)
        older.read(choices(monitor: nil))
        #expect(older.searches == [.now, .interactive])
        older.monitor = false
        #expect(older.searches == [.none])
        #expect(older.sent.search == Components.Schemas.AddSearch.none)
        var oldest = AddForm(result: sintel, requests: false)
        oldest.read(choices(interactiveSearch: nil, monitor: nil))
        oldest.choice.search = .interactive
        #expect(oldest.searches == [.now])
        #expect(oldest.sent.search == .now)
        var request = AddForm(result: station, requests: true)
        request.read(seasons: threeSeasons)
        #expect(!request.choosesSettings)
    }

    /// A title Radarr or Sonarr has, with nothing asked of it: nothing to send.
    @Test func aTitleHeldWithNothingAskedSendsNothing() {
        let held = SearchResult(kind: .movie, tmdbId: 1, title: "Harbor", state: .partial)
        var form = AddForm(result: held, requests: false)
        form.read(choices())
        form.monitor = false
        #expect(form.canSend)
        form.choice.search = .none
        #expect(!form.canSend)
    }

    private let threeSeasons: [SeasonChoice] = [
        .init(number: 1, episodes: 8, state: .available),
        .init(number: 2, episodes: 8, state: .requestable),
        .init(number: 3, state: .requestable),
    ]

    @Test func aNewSeriesIsAddedForItsSeasonsOrItsNextOnes() {
        var form = AddForm(result: station, requests: false)
        #expect(form.offersNextSeasons)
        #expect(form.action == "Add to Sonarr")
        #expect(!form.canSend)
        form.read(choices(seasons: threeSeasons))
        #expect(form.choice == AddChoice(seasons: [2], qualityProfileId: 4, rootFolderPath: "/tv"))
        #expect(form.canSend)
        #expect(form.profileName(6) == "Ultra-HD")
    }

    /// Sonarr has it: no profile or folder, "Add".
    @Test func aSeriesSonarrHasGetsMoreSeasons() {
        let held = SearchResult(kind: .series, tvdbId: 1, title: "Harbor Lights", state: .partial)
        let form = AddForm(result: held, requests: false)
        #expect(form.offersNextSeasons)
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

    @Test func aMovieIsAddedWithoutSeasonsNorNextSeasons() {
        var form = AddForm(result: sintel, requests: false)
        form.read(choices())
        #expect(!form.offersNextSeasons)
        #expect(!form.choosesSeasons)
        #expect(form.canSend)
        #expect(form.action == "Add to Radarr")
    }

    /// Through Seerr: its seasons only, no profile or folder.
    @Test func aRequestTakesSeerrsSeasonsNowOnly() {
        var form = AddForm(result: station, requests: true)
        #expect(!form.offersNextSeasons)
        form.read(seasons: threeSeasons)
        #expect(form.isLoaded)
        #expect(form.action == "Request")
        #expect(form.sent == AddChoice(seasons: [2]))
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

    /// Next seasons: the seasons chosen aren't sent.
    @Test func nextSeasonsSendNoSeason() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: threeSeasons))
        form.choice.nextSeasons = true
        #expect(form.canSend)
        #expect(form.sent.seasons.isEmpty)
        #expect(form.sent.qualityProfileId == 4)
    }

    /// Every season in or asked for: nothing chosen, its seasons can't be sent, Next seasons can.
    @Test func aSeriesWithNothingLeftCanStillFollowItsNextSeasons() {
        var form = AddForm(result: station, requests: false)
        form.read(choices(seasons: [.init(number: 1, state: .available)]))
        #expect(form.choice.seasons.isEmpty)
        #expect(!form.canSend)
        form.choice.nextSeasons = true
        #expect(form.canSend)
    }

    /// What is sent says it twice: as Monitor and Search, and as the mode a Quai Home from before them reads.
    @Test func theBodySaysItToAnOlderHomeToo() {
        let now = AddChoice(seasons: [1, 2]).body(for: station)
        #expect(now.mode == .now)
        #expect(now.monitor == true)
        #expect(now.search == .now)
        #expect(now.seasons == [1, 2])
        #expect(now.interactiveSearch == nil)

        let picked = AddChoice(monitor: false, search: .interactive).body(for: sintel)
        #expect(picked.mode == .now)
        #expect(picked.monitor == false)
        #expect(picked.interactiveSearch == true)
        #expect(picked.seasons == nil)

        let neither = AddChoice(monitor: false, search: Components.Schemas.AddSearch.none).body(for: station)
        #expect(neither.mode == .later)
        #expect(neither.monitor == false)
        #expect(neither.search == Components.Schemas.AddSearch.none)
        #expect(neither.seasons == nil)
    }

    /// Next seasons are a mode of their own: no Monitor, no Search, no season, whatever the sheet held before.
    @Test func theBodyOfNextSeasonsCarriesNoSetting() {
        let body = AddChoice(nextSeasons: true, monitor: false, search: .interactive, qualityProfileId: 4).body(for: station)
        #expect(body.mode == .nextSeasons)
        #expect(body.monitor == nil)
        #expect(body.search == nil)
        #expect(body.seasons == nil)
        #expect(body.interactiveSearch == nil)
        #expect(body.qualityProfileId == 4)
    }

    /// What the app says once added: who looks for it, or where it was left.
    @Test func anAddSaysWhereItLeftTheTitle() {
        #expect(AddChoice().said(of: "Sintel", in: "Radarr") == ("Added", "Radarr is looking for Sintel."))
        #expect(AddChoice(search: .interactive).said(of: "Sintel", in: "Radarr") == ("Added", "Sintel is in Radarr, its release to pick."))
        let none = Components.Schemas.AddSearch.none
        #expect(AddChoice(search: none).said(of: "Sintel", in: "Radarr") == ("Added", "Sintel is in Radarr, monitored."))
        #expect(AddChoice(monitor: false, search: none).said(of: "Sintel", in: "Radarr") == ("Added", "Sintel is in Radarr, not monitored."))
        #expect(AddChoice(nextSeasons: true, search: none).said(of: "Harbor", in: "Sonarr") == ("Following", "Harbor's next seasons download as they air."))
    }

    /// Several movies added with the same settings (a collection's): no interactive search, which is for one title.
    @Test func severalMoviesAreNotOfferedAnInteractiveSearch() {
        var form = AddForm(result: sintel, requests: false, several: true)
        form.read(choices())
        #expect(form.searches == [.now, .none])
        form.monitor = false
        #expect(form.searches == [.none])
        #expect(form.sent.search == .none)
    }
}
