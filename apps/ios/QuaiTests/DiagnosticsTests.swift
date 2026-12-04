import Foundation
import Testing
@testable import Quai

struct DiagnosticsTests {
    private let date = Date(timeIntervalSince1970: 1_796_320_800)

    @Test func saysTheAppTheVersionsAndTheConnection() {
        let report = Diagnostics.report(.init(
            app: "2.6.0 (202612031820)",
            system: "iOS 27.2",
            server: "cloud.quai.stream",
            status: "Connected",
            homeVersion: "3.15.2",
            cloudVersion: "3.16.0",
            update: "3.16.0",
            push: "production"
        ), at: date)
        #expect(report == """
        Quai app 2.6.0 (202612031820) on iOS 27.2
        Push: production
        Quai Cloud: cloud.quai.stream
        Connection: Connected
        Quai Home: 3.15.2
        Quai Cloud version: 3.16.0
        Update available: Quai Home 3.16.0
        Report made: 2026-12-03T18:00:00Z
        """)
    }

    @Test func leavesOutWhatIsntKnownAndSaysTheLastError() {
        let report = Diagnostics.report(.init(
            app: "2.6.0 (1)",
            system: "iOS 27.2",
            status: "Not reachable",
            lastError: "Quai Home isn't connected to Quai Cloud.",
            push: "development"
        ), at: date)
        #expect(report.contains("Quai Cloud: not paired"))
        #expect(report.contains("Last error: Quai Home isn't connected to Quai Cloud."))
        #expect(!report.contains("Quai Home:"))
        #expect(!report.contains("Update available"))
    }

    @Test func aNewerQuaiHomeIsSaidInSettings() {
        #expect(SettingsView.updateLabel(.init(version: "3.16.0")) == "3.16.0 is out")
        #expect(SettingsView.updateLabel(nil) == nil)
    }
}
