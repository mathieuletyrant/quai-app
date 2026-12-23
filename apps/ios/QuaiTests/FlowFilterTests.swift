import Testing
@testable import Quai

@MainActor
struct FlowFilterTests {
    // By their raw values: the generated client's case names for "playback.started" aren't the camel case they look like.
    private static let started = Components.Schemas.EventType(rawValue: "playback.started") ?? .allCases[0]
    private static let stopped = Components.Schemas.EventType(rawValue: "playback.stopped") ?? .allCases[0]
    private let playback = Components.Schemas.Flow(
        id: "playback",
        name: "Playback",
        builtIn: true,
        enabled: true,
        color: "#4FC3F7",
        icon: "play.fill",
        subject: .playback,
        filter: .init(),
        steps: [.init(id: "playing", label: "Playing", icon: "play.fill", on: Self.started, show: .init())],
        endOn: Self.stopped,
        lingerMinutes: 0
    )

    @Test func aNewFlowStartsFromOneOfItsKindAndADeletedBuiltInComesBack() {
        var custom = playback
        custom.id = "tv"
        custom.builtIn = false
        #expect(FlowEditing.bases(in: [custom]).map(\.id) == ["tv"])
        #expect(FlowEditing.bases(in: [custom, playback]).map(\.id) == ["playback"])
        #expect(FlowEditing.deletedBuiltIns(in: [custom, playback]).map(\.id) == ["download", "request", "today"])
    }
}
