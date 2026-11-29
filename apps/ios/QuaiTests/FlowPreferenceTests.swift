import Testing
@testable import Quai

@MainActor
struct FlowPreferenceTests {
    private let offered = ["Living Room TV", "Kids' iPad", "Firefox"]
    private let flow = Components.Schemas.FlowSummary(
        id: "download",
        name: "Download",
        enabled: true,
        subject: .media,
        color: "#FFC230",
        icon: "arrow.down",
        steps: [
            .init(id: "searching", label: "Searching", icon: "magnifyingglass"),
            .init(id: "downloading", label: "Downloading", icon: "arrow.down"),
            .init(id: "available", label: "Ready to watch", icon: "checkmark"),
        ]
    )

    @Test func followsEveryDeviceUntilOneIsUnchecked() {
        let all = Components.Schemas.FlowPreference.standard
        #expect(offered.allSatisfy(all.follows))
        let fewer = all.following("Kids' iPad", false, among: offered)
        #expect(fewer.devices == ["Living Room TV", "Firefox"])
        #expect(!fewer.follows("Kids' iPad"))
    }

    @Test func everyDeviceCheckedAgainFollowsNewOnesToo() {
        let fewer = Components.Schemas.FlowPreference.standard.following("Firefox", false, among: offered)
        #expect(fewer.following("Firefox", true, among: offered).devices == nil)
    }

    @Test func everyDeviceUncheckedFollowsNone() {
        let none = offered.reduce(Components.Schemas.FlowPreference.standard) { $0.following($1, false, among: offered) }
        #expect(none.devices == [])
    }

    @Test func aDeviceJellyfinNoLongerListsIsDropped() {
        let saved = Components.Schemas.FlowPreference(enabled: true, hiddenSteps: [], devices: ["Old TV", "Firefox"])
        #expect(saved.following("Living Room TV", true, among: offered).devices == ["Living Room TV", "Firefox"])
    }

    @Test func stepsHiddenInTheFlowsOrder() {
        let hidden = Components.Schemas.FlowPreference.standard
            .showing("downloading", false, in: flow)
            .showing("searching", false, in: flow)
        #expect(hidden.hiddenSteps == ["searching", "downloading"])
        #expect(hidden.showing("searching", true, in: flow).hiddenSteps == ["downloading"])
    }

    @Test func aFlowsRowSaysWhatThisIPhoneShows() {
        var playback = flow
        playback.subject = .playback
        #expect(SettingsView.state(of: playback, .standard) == "On")
        #expect(SettingsView.state(of: playback, .init(enabled: false, hiddenSteps: [])) == "Off")
        #expect(SettingsView.state(of: playback, .init(enabled: true, hiddenSteps: [], devices: ["Firefox"])) == "1 device")
        #expect(SettingsView.state(of: playback, .init(enabled: true, hiddenSteps: [], devices: [])) == "No device")
        playback.enabled = false
        #expect(SettingsView.state(of: playback, .standard) == "Off in the console")
    }
}
