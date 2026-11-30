import Testing
@testable import Quai

@MainActor
struct FlowFilterTests {
    private let offered = ["Living Room TV", "Kids' iPad", "Firefox"]
    private let playback = Components.Schemas.IphoneFlow(
        id: "playback",
        name: "Jellyfin playback",
        builtIn: true,
        enabled: true,
        color: "#4FC3F7",
        icon: "play.fill",
        subject: .playback,
        filter: .init(),
        steps: [.init(id: "playing", label: "Playing", icon: "play.fill", on: .playbackStarted, show: .init())],
        endOn: .playbackStopped,
        lingerMinutes: 0
    )

    @Test func followsEveryDeviceUntilOneIsUnchecked() {
        let all = Components.Schemas.FlowFilter()
        #expect(offered.allSatisfy(all.follows))
        let fewer = all.following("Kids' iPad", false, among: offered)
        #expect(fewer.devices == ["Living Room TV", "Firefox"])
        #expect(!fewer.follows("Kids' iPad"))
    }

    @Test func everyDeviceCheckedAgainFollowsNewOnesToo() {
        let fewer = Components.Schemas.FlowFilter().following("Firefox", false, among: offered)
        #expect(fewer.following("Firefox", true, among: offered).devices == nil)
    }

    /// Quai reads no device named as every device: the editor keeps the last one on.
    @Test func noDeviceLeftIsEveryDevice() {
        let one = Components.Schemas.FlowFilter(devices: ["Firefox"])
        #expect(one.following("Firefox", false, among: offered).devices == nil)
        #expect(Components.Schemas.FlowFilter(devices: []).follows("Firefox"))
    }

    @Test func aDeviceJellyfinNoLongerListsIsDropped() {
        let saved = Components.Schemas.FlowFilter(devices: ["Old TV", "Firefox"])
        #expect(saved.following("Living Room TV", true, among: offered).devices == ["Living Room TV", "Firefox"])
    }

    @Test func theEditorSavesTheFlowItself() {
        let flow = playback.flow
        #expect(flow.id == "playback" && flow.builtIn && flow.endOn == .playbackStopped)
        #expect(flow.steps == playback.steps)
    }

    @Test func aFlowsRowSaysWhatThisIPhoneShows() {
        var flow = playback
        #expect(SettingsView.state(of: flow) == "On")
        flow.filter.devices = ["Firefox"]
        #expect(SettingsView.state(of: flow) == "1 device")
        flow.filter.devices = ["Firefox", "Living Room TV"]
        #expect(SettingsView.state(of: flow) == "2 devices")
        flow.filter.devices = []
        #expect(SettingsView.state(of: flow) == "On")
        flow.enabled = false
        #expect(SettingsView.state(of: flow) == "Off")
        #expect(!SettingsView.isOn(flow))
    }

    @Test func aNewFlowStartsFromOneOfItsKindAndADeletedBuiltInComesBack() {
        var custom = playback.flow
        custom.id = "tv"
        custom.builtIn = false
        #expect(FlowEditing.bases(in: [custom]).map(\.id) == ["tv"])
        #expect(FlowEditing.bases(in: [custom, playback.flow]).map(\.id) == ["playback"])
        #expect(FlowEditing.deletedBuiltIns(in: [custom, playback.flow]).map(\.id) == ["download", "request", "today"])
    }
}
