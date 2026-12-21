import Testing
@testable import Quai

/// What the add sheet offers and sends: an add straight to Radarr or Sonarr, or a request through Seerr.
struct AddFormTests {
    private let station = SearchResult(kind: .series, tmdbId: 90_228, tvdbId: 422_712, title: "The Quiet Station", state: .requestable)
    private let sintel = SearchResult(kind: .movie, tmdbId: 45_745, title: "Sintel", state: .requestable)

    private func choices(seasons: [SeasonChoice] = []) -> Components.Schemas.AddChoices {
        .init(
            profiles: [.init(id: 4, name: "HD-1080p"), .init(id: 6, name: "Ultra-HD")],
            folders: ["/tv", "/tv-kids"],
            qualityProfileId: 4,
            rootFolderPath: "/tv",
            seasons: seasons
        )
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
