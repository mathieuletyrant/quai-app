import Foundation
import Testing
@testable import Quai

struct ViewersTests {
    private typealias Followed = Components.Schemas.FollowedViewers

    @Test func theRowSaysWhoseThisIPhoneFollows() {
        #expect(Followed.everyone.value == "Everyone")
        #expect(Followed(names: ["marc"], notNamed: false).value == "marc")
        #expect(Followed(names: ["marc", "léa"], notNamed: false).value == "marc, léa")
        #expect(Followed(names: ["marc"], notNamed: true).value == "marc, Not named")
        #expect(Followed(names: [], notNamed: true).value == "Not named")
    }

    @Test func aViewerIsFollowedOrNoLongerTheOthersAsTheyWere() {
        let marc = Followed.everyone.following("marc", true)
        #expect(marc == Followed(names: ["marc"], notNamed: false))
        #expect(marc.following("marc", true).names == ["marc"])
        let both = Followed(names: ["marc"], notNamed: true).following("léa", true)
        #expect(both == Followed(names: ["marc", "léa"], notNamed: true))
        // The last one off: everyone again.
        #expect(marc.following("marc", false) == .everyone)
    }

    /// Those followed stay in the list while the media server doesn't answer, or no longer names them.
    @Test func theViewersToChooseFrom() {
        let followed = Followed(names: ["old"], notNamed: false)
        #expect(ViewersView.offered(nil, followed: followed) == ["old"])
        #expect(ViewersView.offered([.init(name: "marc")], followed: followed) == ["marc", "old"])
        #expect(ViewersView.offered([.init(name: "old"), .init(name: "marc")], followed: followed) == ["old", "marc"])
        #expect(ViewersView.offered([], followed: .everyone).isEmpty)
    }

    /// Nothing to choose without a media server, until the services are known, nor on a Quai Home from before.
    @MainActor @Test func offeredOnlyWithAMediaServer() {
        let connection = Connection()
        connection.disconnect()
        #expect(!connection.offersViewers)
        #expect(connection.followedViewers == .everyone)
        #expect(Connection.offersViewers(home: "3.50.0", services: [.radarr, .plex]))
        #expect(Connection.offersViewers(home: "dev", services: [.silo]))
        #expect(!Connection.offersViewers(home: "3.50.0", services: [.radarr, .sonarr]))
        #expect(!Connection.offersViewers(home: "3.50.0", services: nil))
        #expect(!Connection.offersViewers(home: "3.49.0", services: [.jellyfin]))
        #expect(!Connection.offersViewers(home: nil, services: [.jellyfin]))
    }
}

struct PlaybackCardTests {
    private func playing(_ playback: String?, content: String = "") throws -> RunningActivity {
        let playbackField = playback.map { #","playback":\#($0)"# } ?? ""
        let json = """
        {"attributes":{"key":"playback|1","flowId":"playback","title":"Dune","color":"#B57EDC","icon":"play.fill",\
        "steps":[{"id":"playing","label":"Playing","icon":"play.fill"}]},\
        "content":{"step":0,"tone":"active"\(content)}\(playbackField)}
        """
        return try JSONDecoder().decode(RunningActivity.self, from: Data(json.utf8))
    }

    @Test func theLiveBarSaysWhereItPlaysAndForWhom() throws {
        #expect(try LiveItem.playing(playing(#"{"player":"Living Room TV","viewer":"marc"}"#)).subtitle == "Living Room TV · marc")
        // Its media server names no viewer: none is shown.
        #expect(try LiveItem.playing(playing(#"{"player":"Living Room TV"}"#)).subtitle == "Living Room TV")
        // A Quai Home from before: what its step shows, else the step.
        #expect(try LiveItem.playing(playing(nil, content: #","detail":"Firefox""#)).subtitle == "Firefox")
        #expect(try LiveItem.playing(playing(nil)).subtitle == "Playing")
    }

    @Test func howFarInItIsOfHowLong() throws {
        let now = Date(timeIntervalSince1970: 10_000)
        let running = try PlaybackPosition(playing(#"{"player":"TV","runtimeSeconds":7938,"startsAt":7459}"#), at: now)
        #expect(running.elapsed == 2541)
        #expect(running.times(paused: false)?.at == "42:21")
        #expect(running.times(paused: false)?.length == "2:12:18")
        // Paused: where it stopped, whatever the time.
        let paused = try PlaybackPosition(playing(#"{"player":"TV","runtimeSeconds":7938,"positionSeconds":2541}"#), at: now)
        #expect(paused.times(paused: true)?.at == "Paused · 42:21")
        #expect(paused.times(paused: true)?.length == "2:12:18")
        #expect(paused.progress == 2541.0 / 7938.0)
        // Past its end, or before its start: kept within the title.
        let over = try PlaybackPosition(playing(#"{"player":"TV","runtimeSeconds":100,"startsAt":1}"#), at: now)
        #expect(over.progress == 1 && over.left == 0)
    }

    /// A length its media server doesn't give, or a Quai Home from before: the step's timeline, or none.
    @Test func withoutItsLengthTheStepsTimeline() throws {
        let now = Date(timeIntervalSince1970: 1250)
        let fromStep = try PlaybackPosition(playing(#"{"player":"TV"}"#, content: #","startsAt":1000,"endsAt":2000"#), at: now)
        #expect(fromStep.times(paused: false)?.at == "4:10")
        #expect(fromStep.times(paused: false)?.length == "16:40")
        let none = try PlaybackPosition(playing(nil), at: now)
        #expect(none.times(paused: false) == nil)
        #expect(none.times(paused: true)?.at == "Paused")
        #expect(none.times(paused: true)?.length == nil)
    }

    @Test func itsPosterIsTheLibrarysByItsIds() throws {
        let json = """
        {"items":[\
        {"id":"radarr:1","kind":"movie","title":"Dune","tmdbId":438631,"posterUrl":"https://img/dune.jpg","status":"available","sizeBytes":0},\
        {"id":"sonarr:1","kind":"series","title":"The Bear","tvdbId":403294,"tmdbId":136315,"posterUrl":"https://img/bear.jpg","status":"available","sizeBytes":0}\
        ],"unavailable":[]}
        """
        let library = try JSONDecoder().decode(Components.Schemas.Library.self, from: Data(json.utf8))
        #expect(try playing(#"{"player":"TV","title":{"kind":"movie","tmdbId":438631}}"#).poster(in: library) == "https://img/dune.jpg")
        // An episode's is its series', by the TVDB id, or by the TMDB one alone.
        #expect(try playing(#"{"player":"TV","title":{"kind":"series","tvdbId":403294}}"#).poster(in: library) == "https://img/bear.jpg")
        #expect(try playing(#"{"player":"TV","title":{"kind":"series","tmdbId":136315}}"#).poster(in: library) == "https://img/bear.jpg")
        // Not the movie with a series' id, a title not in the library, one its server doesn't name, no library read.
        #expect(try playing(#"{"player":"TV","title":{"kind":"series","tmdbId":438631}}"#).poster(in: library) == nil)
        #expect(try playing(#"{"player":"TV","title":{"kind":"movie","tmdbId":1}}"#).poster(in: library) == nil)
        #expect(try playing(#"{"player":"TV"}"#).poster(in: library) == nil)
        #expect(try playing(#"{"player":"TV","title":{"kind":"movie","tmdbId":438631}}"#).poster(in: nil) == nil)
    }
}
