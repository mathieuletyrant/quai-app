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

    @Test func aPlaybackFlowFollowsEveryoneUntilItsFilterNamesViewers() {
        var filter = Components.Schemas.FlowFilter()
        #expect(filter.followedViewers == .everyone)
        filter.viewers = .init(names: ["marc"], notNamed: true)
        #expect(filter.followedViewers == .init(names: ["marc"], notNamed: true))
    }

    @Test func aPlaybackFlowFollowsEveryPlayerUntilItNamesSome() {
        let every = Components.Schemas.FlowFilter()
        #expect(every.followedPlayers.isEmpty)
        let tv = every.following(player: "TV Salon", true)
        #expect(tv.players == ["TV Salon"])
        // Followed twice is once; another comes after.
        #expect(tv.following(player: "TV Salon", true).players == ["TV Salon"])
        #expect(tv.following(player: "Chrome", true).players == ["TV Salon", "Chrome"])
        // One never followed taken off changes nothing; the last one taken off is every player again.
        #expect(tv.following(player: "Chrome", false) == tv)
        #expect(tv.following(player: "TV Salon", false) == every)
    }

    @Test func thePlayersToChooseAreThoseListedThenThoseFollowedNoServerListsAnyMore() {
        let listed = [Components.Schemas.Player(name: "TV Salon"), .init(name: "Chrome")]
        #expect(FlowEditing.offeredPlayers(listed, followed: []) == ["TV Salon", "Chrome"])
        #expect(FlowEditing.offeredPlayers(listed, followed: ["Chrome", "Old TV"]) == ["TV Salon", "Chrome", "Old TV"])
        // Not read yet, or no media server answered: those followed alone, so each can be taken off.
        #expect(FlowEditing.offeredPlayers(nil, followed: ["Old TV"]) == ["Old TV"])
        #expect(FlowEditing.offeredPlayers([], followed: []).isEmpty)
    }

    @Test func aStepOnTheFlowsEndEventMakesItEndAtItsLastStep() {
        // The built-in playback flow ends on Playback stopped: a step added on it would be refused.
        var stops = playback
        stops.steps.append(.init(id: "step-2", label: "Stopped", icon: "stop.fill", on: Self.stopped, show: .init()))
        let apart = FlowEditing.endingApart(stops)
        #expect(apart.endOn == nil)
        #expect(apart.steps == stops.steps)
        // No step on its end event, or no end event: as it is.
        #expect(FlowEditing.endingApart(playback) == playback)
        #expect(FlowEditing.endingApart(apart) == apart)
    }

    @Test func aNewFlowStartsFromOneOfItsKindAndADeletedBuiltInComesBack() {
        var custom = playback
        custom.id = "tv"
        custom.builtIn = false
        #expect(FlowEditing.bases(in: [custom]).map(\.id) == ["tv"])
        #expect(FlowEditing.bases(in: [custom, playback]).map(\.id) == ["playback"])
        #expect(FlowEditing.deletedBuiltIns(in: [custom, playback]).map(\.id) == ["download", "request"])
    }
}
