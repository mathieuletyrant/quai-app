import Foundation
import Testing
@testable import Quai

extension RunningPlayback {
    /// A playback as Quai Home lists it: `playback` and `more` are pieces of its JSON.
    static func test(
        _ title: String = "Dune", key: String = "playback:s1:i1", paused: Bool = false,
        playback: String = #"{"player":"Living Room TV"}"#, more: String = #""actions":["playback.playPause","playback.stop"]"#
    ) throws -> RunningPlayback {
        let json = #"{"key":"\#(key)","title":"\#(title)","paused":\#(paused),"playback":\#(playback),\#(more)}"#
        return try JSONDecoder().decode(RunningPlayback.self, from: Data(json.utf8))
    }
}

struct PendingPlaybackTests {
    private func playing() throws -> RunningPlayback {
        try .test(playback: #"{"player":"TV","runtimeSeconds":1000,"startsAt":1000}"#)
    }

    private func paused(at seconds: Double) throws -> RunningPlayback {
        try .test(paused: true, playback: #"{"player":"TV","runtimeSeconds":1000,"positionSeconds":\#(seconds)}"#)
    }

    @Test func aTapShowsAtOnceAndHoldsUntilTheServerAgrees() throws {
        var pending = PendingPlayback()
        let now = Date(timeIntervalSince1970: 1500)
        try pending.toggle(playing(), now: now)

        // The server hasn't seen the pause yet: the app still shows it, frozen where it was.
        let early = try pending.apply(to: [playing()], now: now.addingTimeInterval(2))
        #expect(early[0].paused)
        #expect(early[0].playback.positionSeconds == 500)
        #expect(early[0].playback.startsAt == nil)

        // The server agrees: its state is shown, and the tap is forgotten.
        let agreed = try pending.apply(to: [paused(at: 510)], now: now.addingTimeInterval(4))
        #expect(agreed[0].playback.positionSeconds == 510)
        let later = try pending.apply(to: [playing()], now: now.addingTimeInterval(5))
        #expect(!later[0].paused)
    }

    @Test func aTapTheServerNeverConfirmsWearsOff() throws {
        var pending = PendingPlayback()
        let now = Date(timeIntervalSince1970: 1500)
        try pending.toggle(playing(), now: now)
        let shown = try pending.apply(to: [playing()], now: now.addingTimeInterval(PendingPlayback.hold + 1))
        #expect(!shown[0].paused)
    }

    @Test func aTapTheServerRefusedShowsWhatItSaysAgain() throws {
        var pending = PendingPlayback()
        let now = Date(timeIntervalSince1970: 1500)
        let playback = try playing()
        pending.toggle(playback, now: now)
        pending.forget(playback)
        #expect(!pending.apply(to: [playback], now: now)[0].paused)
    }

    @Test func resumingMovesTheTimelineOnFromWhereItStopped() throws {
        let resumed = try PendingPlayback.toggled(paused(at: 250), now: Date(timeIntervalSince1970: 5000))
        #expect(!resumed.paused)
        #expect(resumed.playback.startsAt == 4750)
        #expect(resumed.playback.positionSeconds == nil)
    }
}

/// What the app shows of a playback: where, for whom, in which app, what is played and how it is sent.
struct PlaybackCardTests {
    @Test func theLiveBarSaysWhereItPlaysAndForWhom() throws {
        #expect(try LiveItem.playing(.test(playback: #"{"player":"Living Room TV","viewer":"marc"}"#)).subtitle == "Living Room TV · marc")
        // Its media server names no viewer: none is shown.
        #expect(try LiveItem.playing(.test()).subtitle == "Living Room TV")
        // Paused: its button says it, or the line does when its player takes none.
        #expect(try LiveItem.playing(.test(paused: true)).subtitle == "Living Room TV")
        #expect(try LiveItem.playing(.test(paused: true, more: #""actions":["playback.stop"]"#)).subtitle == "Paused · Living Room TV")
    }

    @Test func theCardSaysItsAppBesideItsViewer() throws {
        #expect(try RunningPlayback.test(more: #""app":"Apple TV","actions":[]"#).appAndViewer == "Apple TV")
        let watched = #"{"player":"TV","viewer":"marc"}"#
        #expect(try RunningPlayback.test(playback: watched, more: #""app":"Apple TV","actions":[]"#).appAndViewer == "Apple TV · marc")
        #expect(try RunningPlayback.test(playback: watched).appAndViewer == "marc")
        #expect(try RunningPlayback.test().appAndViewer == nil)
    }

    @Test func stopAloneAsksFirstSayingWhatItStopsAndWhere() throws {
        let playback = try RunningPlayback.test()
        #expect(playback.question(before: .stop) == "Stop “Dune” on Living Room TV?")
        #expect(playback.question(before: .playPause) == nil)
    }

    @Test func onlyTheButtonsItsPlayerTakes() throws {
        #expect(try RunningPlayback.test().buttons == [.playPause, .stop])
        #expect(try RunningPlayback.test(more: #""actions":["playback.stop"]"#).buttons == [.stop])
        #expect(try RunningPlayback.test(more: #""actions":[]"#).buttons.isEmpty)
    }

    @Test func aStreamSaysItsFileAndWhatItsPlayerIsSentInstead() throws {
        let playback = try RunningPlayback.test(more: #"""
        "video":{"file":"4K · HEVC","sent":"720p · H.264","method":"transcode"},"audio":{"file":"E-AC-3 5.1","method":"directPlay"},"actions":[]
        """#)
        #expect(playback.video?.delivery == "→ 720p · H.264")
        #expect(playback.video?.spokenDelivery == "Transcoding, 720p · H.264")
        #expect(playback.audio?.delivery == "Direct play")
        // How it is sent alone.
        #expect(Components.Schemas.PlaybackStream(method: .transcode).delivery == "Transcoding")
    }

    @Test func howFarInItIsOfHowLong() throws {
        let now = Date(timeIntervalSince1970: 10_000)
        let running = try PlaybackPosition(.test(playback: #"{"player":"TV","runtimeSeconds":7938,"startsAt":7459}"#), at: now)
        #expect(running.elapsed == 2541)
        #expect(running.times(paused: false)?.at == "42:21")
        #expect(running.times(paused: false)?.length == "2:12:18")
        // Paused: where it stopped, whatever the time.
        let paused = try PlaybackPosition(.test(paused: true, playback: #"{"player":"TV","runtimeSeconds":7938,"positionSeconds":2541}"#), at: now)
        #expect(paused.times(paused: true)?.at == "Paused · 42:21")
        #expect(paused.times(paused: true)?.length == "2:12:18")
        #expect(paused.progress == 2541.0 / 7938.0)
        // Past its end, or before its start: kept within the title.
        let over = try PlaybackPosition(.test(playback: #"{"player":"TV","runtimeSeconds":100,"startsAt":1}"#), at: now)
        #expect(over.progress == 1 && over.elapsed == over.length)
        #expect(Format.clock(3725) == "1:02:05")
        #expect(Format.clock(65) == "1:05")
    }

    @Test func withoutItsLengthHowFarInItIsAndNoBar() throws {
        let now = Date(timeIntervalSince1970: 1250)
        let live = try PlaybackPosition(.test(playback: #"{"player":"TV","startsAt":1000}"#), at: now)
        #expect(live.progress == nil)
        #expect(live.times(paused: false)?.at == "4:10")
        #expect(live.times(paused: false)?.length == nil)
        // Where it is isn't known either.
        let none = try PlaybackPosition(.test(playback: #"{"player":"TV"}"#), at: now)
        #expect(none.progress == nil)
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
        func poster(_ title: String, in library: Components.Schemas.Library?) throws -> String? {
            try RunningPlayback.test(playback: #"{"player":"TV","title":\#(title)}"#).poster(in: library)
        }
        #expect(try poster(#"{"kind":"movie","tmdbId":438631}"#, in: library) == "https://img/dune.jpg")
        // An episode's is its series', by the TVDB id, or by the TMDB one alone.
        #expect(try poster(#"{"kind":"series","tvdbId":403294}"#, in: library) == "https://img/bear.jpg")
        #expect(try poster(#"{"kind":"series","tmdbId":136315}"#, in: library) == "https://img/bear.jpg")
        // Not the movie with a series' id, a title not in the library, one its server doesn't name, no library read.
        #expect(try poster(#"{"kind":"series","tmdbId":438631}"#, in: library) == nil)
        #expect(try poster(#"{"kind":"movie","tmdbId":1}"#, in: library) == nil)
        #expect(try RunningPlayback.test().poster(in: library) == nil)
        #expect(try poster(#"{"kind":"movie","tmdbId":438631}"#, in: nil) == nil)
    }
}
