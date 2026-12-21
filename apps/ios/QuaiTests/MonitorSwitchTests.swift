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
        #expect(MonitorSwitch.action(monitored: true).title == "Stop monitoring")
        #expect(MonitorSwitch.action(monitored: false).title == "Monitor")
        #expect(MonitorSwitch.failureTitle(turningOn: true) == "Couldn't monitor it")
        #expect(MonitorSwitch.failureTitle(turningOn: false) == "Couldn't stop monitoring it")
    }
}
