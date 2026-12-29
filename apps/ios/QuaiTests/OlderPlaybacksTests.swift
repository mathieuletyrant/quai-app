import Foundation
import Testing
@testable import Quai

/// Temporary (docs/temporary-code.md): what plays, from the activities of a Quai Home that doesn't list it.
struct OlderPlaybacksTests {
    private func activity(
        _ flowId: String = "playback", tone: String = "active", playback: String? = nil, content: String = ""
    ) throws -> RunningActivity {
        let playbackField = playback.map { #","playback":\#($0)"# } ?? ""
        let json = """
        {"attributes":{"key":"\(flowId)|1","flowId":"\(flowId)","title":"Dune","color":"#B57EDC","icon":"play.fill",\
        "steps":[{"id":"playing","label":"Playing","icon":"play.fill","actions":["playback.playPause","playback.stop"]}]},\
        "content":{"step":0,"tone":"\(tone)"\(content)}\(playbackField)}
        """
        return try JSONDecoder().decode(RunningActivity.self, from: Data(json.utf8))
    }

    @Test func thePlaybacksItsFlowsFollowStillGoingOn() throws {
        let read = try [activity(), activity("download"), activity(tone: "done")]
        let subjects: [String: Components.Schemas.FlowSubject] = ["playback": .playback, "download": .media]
        let playbacks = RunningPlayback.ofFlows(read, subjects: subjects)
        #expect(playbacks.map(\.key) == ["playback|1"])
        #expect(playbacks.map(\.buttons) == [[.playPause, .stop]])
        #expect(RunningPlayback.ofFlows([], subjects: subjects).isEmpty)
        #expect(WhatsNew.home("3.58.0", has: WhatsNew.playbacksHome) && !WhatsNew.home("3.57.2", has: WhatsNew.playbacksHome))
        // A press goes to its activity, whatever is known since of the Quai Home; one Quai Home lists, to the playback.
        #expect(playbacks.filter { !$0.isOfFlow }.isEmpty)
        #expect(try !RunningPlayback.test(key: "playback:plex:abc:101").isOfFlow)
    }

    @Test func whereItPlaysIsWhatItsStepShowsElseTheStep() throws {
        #expect(try RunningPlayback(activity(playback: #"{"player":"TV","viewer":"marc"}"#)).playerAndViewer == "TV · marc")
        #expect(try RunningPlayback(activity(content: #","detail":"Firefox""#)).playerAndViewer == "Firefox")
        #expect(try RunningPlayback(activity()).playerAndViewer == "Playing")
    }

    @Test func withoutItsLengthTheStepsTimeline() throws {
        let now = Date(timeIntervalSince1970: 1250)
        let running = try RunningPlayback(activity(playback: #"{"player":"TV"}"#, content: #","startsAt":1000,"endsAt":2000"#))
        #expect(PlaybackPosition(running, at: now).elapsed == 250)
        let paused = try RunningPlayback(activity(content: #","startsAt":1000,"endsAt":2000,"paused":true,"progress":0.1"#))
        #expect(paused.paused)
        #expect(PlaybackPosition(paused, at: now).elapsed == 100)
        #expect(try PlaybackPosition(RunningPlayback(activity()), at: now).elapsed == nil)
    }
}
