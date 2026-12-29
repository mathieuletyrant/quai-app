import Foundation
import Testing
@testable import Quai

struct ActivityStateTests {
    @Test func decodesTheServersContent() throws {
        let json = #"{"step":1,"tone":"active","progress":0.5,"bytesPerSecond":1000,"remainingSeconds":60}"#
        let state = try JSONDecoder().decode(QuaiActivityAttributes.ContentState.self, from: Data(json.utf8))
        #expect(state.step == 1)
        #expect(state.progress == 0.5)
        #expect(state.endsAt == nil)
    }

    @Test func decodesAPlaybackCountdown() throws {
        let json = #"{"step":0,"tone":"active","endsAt":1795020000,"detail":"TV Salon"}"#
        let state = try JSONDecoder().decode(QuaiActivityAttributes.ContentState.self, from: Data(json.utf8))
        #expect(state.endsAt == 1_795_020_000)
        #expect(state.detail == "TV Salon")
    }

    @Test func decodesTheAttributes() throws {
        let json = ##"{"key":"download|movie:tmdb:1","flowId":"download","title":"Dune","color":"#FFC230","icon":"arrow.down","steps":[{"id":"downloading","label":"Downloading","icon":"arrow.down"},{"id":"available","label":"Ready to watch","icon":"checkmark"}]}"##
        let attributes = try JSONDecoder().decode(QuaiActivityAttributes.self, from: Data(json.utf8))
        #expect(attributes.steps.map(\.id) == ["downloading", "available"])
        #expect(attributes.showsSteps)
    }

    @Test func aRequestShowsItsButtonsNotItsSteps() throws {
        let json = ##"{"key":"requests|request:1","flowId":"requests","title":"Send Help","color":"#8B8CF8","icon":"person.badge.clock","steps":[{"id":"pending","label":"To approve","icon":"person.badge.clock","actions":["request.approve","request.decline"]},{"id":"approved","label":"Approved","icon":"checkmark"}]}"##
        let attributes = try JSONDecoder().decode(QuaiActivityAttributes.self, from: Data(json.utf8))
        #expect(!attributes.showsSteps)
    }
}

struct ActivityActionTests {
    @Test func namesMatchTheServersCatalog() {
        #expect(ActivityAction.allCases.map(\.rawValue) == ["playback.playPause", "playback.stop", "request.approve", "request.decline"])
    }

    @Test func playPauseShowsWhatATapWillDo() {
        #expect(ActivityAction.playPause.symbol(paused: true) == "play.fill")
        #expect(ActivityAction.playPause.symbol(paused: false) == "pause.fill")
    }

    @Test func decodesAStepsButtons() throws {
        let json = #"{"id":"playing","label":"Playing","icon":"play.fill","actions":["playback.playPause","playback.stop"]}"#
        let step = try JSONDecoder().decode(QuaiActivityAttributes.Step.self, from: Data(json.utf8))
        #expect(step.actions?.compactMap(ActivityAction.init(rawValue:)) == [.playPause, .stop])
    }
}

struct PairingLinkTests {
    @Test func readsTheConsolesQRCode() throws {
        let url = try #require(URL(string: "quai://pair?code=ABCD2345&url=http%3A%2F%2Fumbrel.local%3A3078&url=https%3A%2F%2Fquai.example.com"))
        let link = try #require(PairingLink(url))
        #expect(link.code == "ABCD2345")
        #expect(link.serverURLs.map(\.absoluteString) == ["http://umbrel.local:3078", "https://quai.example.com"])
    }

    @Test func ignoresOtherLinks() throws {
        #expect(try PairingLink(#require(URL(string: "quai://other?code=X"))) == nil)
        #expect(try PairingLink(#require(URL(string: "quai://pair"))) == nil)
    }

    @Test func theScannerTakesTheConsolesCodeAndNoOther() {
        #expect(PairingLink(scanned: "quai://pair?code=ABCD2345&url=https%3A%2F%2Fcloud.quai.stream\n")?.code == "ABCD2345")
        #expect(PairingLink(scanned: "https://quai.stream") == nil)
        #expect(PairingLink(scanned: "WIFI:S:Home;;") == nil)
        #expect(PairingLink(scanned: "") == nil)
    }

    @Test func aTypedCodeNeedsAnAddressToGoWith() {
        let typed = PairingLink(typedCode: " ABCD2345 ", address: " https://cloud.quai.stream ")
        #expect(typed?.code == "ABCD2345")
        #expect(typed?.serverURLs.map(\.absoluteString) == ["https://cloud.quai.stream"])
        #expect(PairingLink(typedCode: " ", address: PairingLink.hostedCloud) == nil)
        #expect(PairingLink(typedCode: "ABCD2345", address: "") == nil)
        #expect(PairingLink(typedCode: "ABCD2345", address: "cloud.quai.stream") == nil)
        // The demo home's code, with or without its address.
        #expect(PairingLink(typedCode: "quaidemo ", address: PairingLink.hostedCloud) == .demo)
        #expect(PairingLink(typedCode: "QUAIDEMO", address: "https://demo.quai.stream") == .demo)
    }

    @Test func theDemoHomeIsKnownByItsServer() {
        #expect(PairingLink.demo.serverURLs.map(\.absoluteString) == ["https://demo.quai.stream"])
        #expect(PairingLink.isDemo(PairingLink.demo.serverURLs.first))
        #expect(!PairingLink.isDemo(URL(string: PairingLink.hostedCloud)))
        #expect(!PairingLink.isDemo(nil))
    }

    /// A device that can't read a code isn't told to allow the camera.
    @Test func theScannerSaysWhatIsMissing() {
        #expect(PairingScanner.Camera(supported: true, granted: true) == .ready)
        #expect(PairingScanner.Camera(supported: true, granted: false) == .denied)
        #expect(PairingScanner.Camera(supported: false, granted: false) == .missing)
    }
}

struct TodayTests {
    private func activity(_ flowId: String, _ title: String, tone: String = "active", progress: Double? = nil) throws -> RunningActivity {
        let progressField = progress.map { #","progress":\#($0)"# } ?? ""
        let json = """
        {"attributes":{"key":"\(flowId)|\(title)","flowId":"\(flowId)","title":"\(title)","color":"#FFC230","icon":"arrow.down",\
        "steps":[{"id":"a","label":"Searching","icon":"magnifyingglass"},{"id":"b","label":"Downloading","icon":"arrow.down"}]},\
        "content":{"step":0,"tone":"\(tone)"\(progressField)}}
        """
        return try JSONDecoder().decode(RunningActivity.self, from: Data(json.utf8))
    }

    @Test func groupsActivitiesByWhatTheyFollow() throws {
        let today = try Today([
            activity("download", "Dune", progress: 0.2),
            activity("download", "Runner", progress: 0.6),
            activity("download", "Nero"),
            activity("download", "Severance", tone: "done"),
            activity("playback", "The Bear"),
        ], subjects: ["download": .media, "playback": .playback])
        #expect(today.downloading.map(\.attributes.title) == ["Runner", "Dune"])
        #expect(today.requested.map(\.attributes.title) == ["Nero"])
    }

    @Test func theLiveBarShowsPlaybackFirstThenEverythingOnItsWay() throws {
        let today = try Today([
            activity("download", "Dune", progress: 0.2),
            activity("download", "Nero"),
            activity("download", "Runner", progress: 0.6),
        ], subjects: ["download": .media])
        let live = try LiveNow([.test("The Bear")], today)
        #expect(live.items.map(\.title) == ["The Bear", "Runner", "Dune", "Nero"])
        #expect(live.playing.map(\.title) == ["The Bear"])
        #expect(live.media.map(\.attributes.title) == ["Runner", "Dune", "Nero"])
        // Searching or importing, with no progress: still on its way, still in the bar.
        #expect(try !LiveNow([], Today([activity("download", "Nero")], subjects: [:])).isEmpty)
        #expect(try LiveNow([], Today([activity("download", "Severance", tone: "done")], subjects: [:])).isEmpty)
    }

    @Test func theLiveBarFloatsOverEveryTabButActivity() throws {
        let live = try LiveNow([], Today([activity("download", "Nero")], subjects: [:]))
        #expect(live.showsBar(over: .home))
        #expect(live.showsBar(over: .library))
        #expect(live.showsBar(over: .settings))
        #expect(live.showsBar(over: .search))
        #expect(!live.showsBar(over: .activity))
        #expect(!LiveNow([], Today([], subjects: [:])).showsBar(over: .home))
    }

    /// What plays is a list of its own, whatever the flows follow: a flow's Live Activity of it adds nothing.
    @Test func aPlaybacksActivityIsNotAmongWhatIsLive() throws {
        let subjects: [String: Components.Schemas.FlowSubject] = ["download": .media, "playback": .playback]
        let playing = try activity("playback", "The Bear")
        #expect(playing.isPlayback(subjects: subjects))
        #expect(try !activity("download", "Dune", progress: 0.2).isPlayback(subjects: subjects))
        // Its flow not read yet: an earlier Quai Home's doesn't say it, one's of now does.
        #expect(!playing.isPlayback(subjects: [:]))
        var said = playing
        said.playback = .init(player: "TV")
        #expect(said.isPlayback(subjects: [:]))
        #expect(LiveNow([], Today([playing], subjects: subjects)).isEmpty)
    }

    @Test func removeIsOfferedOnATitleOnItsWayNeverOnAPlaybackOrOneDone() throws {
        let subjects: [String: Components.Schemas.FlowSubject] = ["download": .media, "playback": .playback]
        #expect(try activity("download", "Stick").isRemovable(subjects: subjects))
        #expect(try activity("download", "Dune", progress: 0.2).isRemovable(subjects: subjects))
        #expect(try !activity("playback", "The Bear").isRemovable(subjects: subjects))
        #expect(try !activity("download", "Severance", tone: "done").isRemovable(subjects: subjects))
        // Its flow not read yet: shown as media, but it may be a playback.
        #expect(try !activity("playback", "The Bear").isRemovable(subjects: ["download": .media]))
        #expect(try !activity("download", "Stick").isRemovable(subjects: [:]))
    }

    @Test func aDownloadWithoutSpeedShowsItsStep() throws {
        let item = try LiveItem.media(activity("download", "Dune", progress: 0.2))
        #expect(item.subtitle == "Searching")
    }

    @Test func anUnknownFlowIsMediaAndNothingIsEmpty() throws {
        #expect(LiveNow([], Today([], subjects: [:])).isEmpty)
        let today = try Today([activity("anime", "Frieren")], subjects: [:])
        #expect(today.requested.count == 1)
    }
}

struct LibraryItemTests {
    @Test func decodesTheServersLibrary() throws {
        let json = #"{"items":[{"id":"movie:48","kind":"movie","title":"Runner","year":2026,"posterUrl":"https://image.tmdb.org/t/p/original/a.jpg","status":"downloading","progress":0.63,"addedAt":1795035524,"sizeBytes":0},{"id":"series:7","kind":"series","title":"The Bear","status":"available","sizeBytes":9663676416,"episodes":{"have":8,"total":8}}],"disk":{"freeBytes":759102349312,"totalBytes":1800360124416},"unavailable":[]}"#
        let library = try JSONDecoder().decode(Components.Schemas.Library.self, from: Data(json.utf8))
        #expect(library.items.map(\.caption) == ["Movie · 2026", "Series"])
        #expect(library.items[0].posterThumbnail?.absoluteString == "https://image.tmdb.org/t/p/w342/a.jpg")
        #expect(library.items[0].status == .downloading)
        #expect(library.items[1].episodes?.total == 8)
    }

    @Test func scopesAndFilters() throws {
        let json = #"[{"id":"movie:1","kind":"movie","title":"A","status":"wanted","sizeBytes":0},{"id":"series:2","kind":"series","title":"B","status":"available","sizeBytes":1}]"#
        let items = try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
        #expect(KindFilter.series.apply(items).map(\.id) == ["series:2"])
        #expect(items.filter(LibraryFilter.wanted.includes).map(\.id) == ["movie:1"])
    }
    @Test func aMovieStillToComeSaysItsReleaseDayInTheGrid() throws {
        let json = #"[{"id":"movie:1","kind":"movie","title":"A","year":2026,"status":"wanted","releaseDay":"2026-11-17","sizeBytes":0},{"id":"movie:2","kind":"movie","title":"B","year":2027,"status":"notAvailable","releaseDay":"2027-01-12","sizeBytes":0},{"id":"movie:3","kind":"movie","title":"C","year":2024,"status":"available","releaseDay":"2024-04-16","sizeBytes":1},{"id":"movie:4","kind":"movie","title":"D","year":2026,"status":"wanted","sizeBytes":0},{"id":"movie:5","kind":"movie","title":"E","year":2026,"status":"wanted","releaseDay":"2026-10-02","sizeBytes":0}]"#
        let items = try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
        let british = Locale(identifier: "en_GB")
        #expect(items.map { $0.gridCaption(locale: british) } == [
            "Movie · 17 Nov 2026", "Movie · 12 Jan 2027", "Movie · 2024", "Movie · 2026", "Movie · 2 Oct 2026",
        ])
    }

    @Test func aTitleKeepsItsPagesInRadarrAndSonarrAtHomeFirst() throws {
        let json = #"[{"id":"movie:12","kind":"movie","title":"Dune","status":"available","sizeBytes":1,"webUrls":["http://umbrel.local:7878/movie/693134","https://radarr.example.com/movie/693134"]},{"id":"series:3","kind":"series","title":"Severance","status":"wanted","sizeBytes":0,"webUrls":["https://sonarr.example.com/series/severance"]},{"id":"movie:1","kind":"movie","title":"A","status":"wanted","sizeBytes":0}]"#
        let items = try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
        #expect(items[0].webUrls == ["http://umbrel.local:7878/movie/693134", "https://radarr.example.com/movie/693134"])
        #expect(items[1].serviceName == "Sonarr")
        #expect(items[2].webUrls == nil)
    }
}

/// A title on its way, in Live now, opens its library page: the activity's key names it.
struct LiveTitleTests {
    private func activity(key: String) throws -> RunningActivity {
        let json = """
        {"attributes":{"key":"\(key)","flowId":"download","title":"Title","color":"#FFC230","icon":"arrow.down",\
        "steps":[{"id":"a","label":"Searching","icon":"magnifyingglass"}]},"content":{"step":0,"tone":"active"}}
        """
        return try JSONDecoder().decode(RunningActivity.self, from: Data(json.utf8))
    }

    private let library = try? JSONDecoder().decode(Components.Schemas.Library.self, from: Data(#"""
    {"items":[
      {"id":"movie:333","kind":"movie","title":"Noël chez les Cooper","tmdbId":333348,"status":"wanted","sizeBytes":0},
      {"id":"series:7","kind":"series","title":"Severance","tmdbId":95396,"tvdbId":371980,"status":"downloading","sizeBytes":1},
      {"id":"series:8","kind":"series","title":"Same TMDB id","tmdbId":333348,"status":"available","sizeBytes":1}
    ],"unavailable":[]}
    """#.utf8))

    @Test func aMovieIsFoundByItsTmdbId() throws {
        #expect(try activity(key: "download|movie:tmdb:333348").title(in: library)?.id == "movie:333")
    }

    @Test func aSeriesIsFoundByItsTvdbIdWhateverTheTorrent() throws {
        #expect(try activity(key: "download|series:tvdb:371980").title(in: library)?.id == "series:7")
        #expect(try activity(key: "download|series:tvdb:371980:dl:ABC123").title(in: library)?.id == "series:7")
    }

    @Test func nothingOpensWithoutATitleOfTheLibrary() throws {
        // Not in the library (yet), or the library not read.
        #expect(try activity(key: "download|movie:tmdb:1").title(in: library) == nil)
        #expect(try activity(key: "download|movie:tmdb:333348").title(in: nil) == nil)
        // Another subject, or a key without its flow.
        #expect(try activity(key: "requests|request:12").title(in: library) == nil)
        #expect(try activity(key: "playback|playback:abc:def").title(in: library) == nil)
        #expect(try activity(key: "movie:tmdb:333348").title(in: library) == nil)
    }
}
