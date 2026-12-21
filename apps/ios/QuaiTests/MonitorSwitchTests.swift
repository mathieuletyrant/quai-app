import Foundation
import Testing
@testable import Quai

/// The Title page's Monitor switch.
struct MonitorSwitchTests {
    private func detail(_ fields: String) throws -> TitleDetail {
        try JSONDecoder().decode(TitleDetail.self, from: Data(#"{"id":"movie:48","searchable":false\#(fields)}"#.utf8))
    }

    @Test func itStandsAsRadarrOrSonarrSaysAndIsMissingFromAnOlderQuaiHome() throws {
        #expect(try detail(#","monitored":true"#).monitored == true)
        #expect(try detail(#","monitored":false"#).monitored == false)
        #expect(try detail("").monitored == nil)
    }

    @Test func itSaysWhatTheServiceDoesWithTheTitle() {
        #expect(MonitorSwitch.line(on: true, serviceName: "Radarr") == "Radarr downloads what it misses")
        #expect(MonitorSwitch.line(on: false, serviceName: "Sonarr") == "Sonarr downloads nothing for it")
        #expect(MonitorSwitch.failureTitle(turningOn: true) == "Couldn't monitor it")
        #expect(MonitorSwitch.failureTitle(turningOn: false) == "Couldn't stop monitoring it")
        #expect(MonitorSwitch.episodeLabel(on: true, episode: 3) == "Stop monitoring episode 3")
        #expect(MonitorSwitch.episodeLabel(on: false, episode: 3) == "Monitor episode 3")
        #expect(MonitorSwitch.seasonLabel(on: true, season: "Season 2") == "Stop monitoring Season 2")
        #expect(MonitorSwitch.seasonLabel(on: false, season: "Specials") == "Monitor Specials")
        #expect(MonitorSwitch.nextSeasonsLine(on: true) == "Sonarr monitors each new season")
        #expect(MonitorSwitch.nextSeasonsLine(on: false) == "Sonarr leaves new seasons not monitored")
    }

    /// A season's or an episode's switch shows what it is being turned to, and waits for its answer.
    @Test func aSwitchBeingTurnedShowsWhereItGoesAndWaits() {
        let monitoring = SeasonsMonitoring(series: true, switching: ["series:3:s2": false]) { _, _ in }
        #expect(!monitoring.isOn("series:3:s2", true))
        #expect(!monitoring.canTurn("series:3:s2"))
        #expect(monitoring.isOn("series:3:s1", true))
        #expect(monitoring.canTurn("series:3:s1"))
    }

    /// Sonarr downloads nothing of a series it doesn't monitor: its seasons' and episodes' switches wait.
    @Test func aSeriesNotMonitoredHoldsItsSeasonsAndEpisodes() {
        let monitoring = SeasonsMonitoring(series: false, switching: [:]) { _, _ in }
        #expect(!monitoring.canTurn("series:3:s1"))
        #expect(monitoring.isOn("series:3:s1:e1", true))
    }
}
