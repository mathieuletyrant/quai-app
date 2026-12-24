import Foundation
import OpenAPIRuntime

// This iPhone's own flows (GLOSSARY: Flow), and what they are built from.
extension Connection {
    /// This iPhone's flows in full, as the editor changes them. Another iPhone has its own.
    func listFlows() async throws -> [Components.Schemas.Flow] {
        try await reading { try await $0.listFlows().ok.body.json }
    }

    /// Reads the events and buttons a flow is built from again, kept in `flowCatalog`.
    func loadFlowCatalog() async throws {
        let events = try await reading { try await $0.getCatalog().ok.body.json }
        let actions = try await reading { try await $0.getActionCatalog().ok.body.json }
        flowCatalog = FlowCatalog(events: events, actions: actions)
    }

    /// A playback flow chooses its viewers and its players: its Quai Home keeps them in its filter.
    var playbackFlowsFollow: Bool { WhatsNew.home(health?.version, has: WhatsNew.flowFollowsHome) }

    /// Reads the players the home's media servers know again, kept in `players`.
    func loadPlayers() async throws {
        players = try await reading { try await $0.listPlayers().ok.body.json }
    }

    /// Saves a flow under its id (a new one: from its name); the list follows at once.
    func saveFlow(_ flow: Components.Schemas.Flow) async throws -> Components.Schemas.Flow {
        let saved = try await requiredClient().saveFlow(path: .init(id: flow.id), body: .json(flow)).ok.body.json
        flows = flows.map { FlowEditing.keeping(saved, in: $0) }
        Task { await loadPreferences() }
        return saved
    }

    /// Deletes one of this iPhone's flows, a built-in one too; its running activities end.
    func removeFlow(_ id: String) async throws {
        _ = try await requiredClient().removeFlow(path: .init(id: id)).noContent
        flows = flows?.filter { $0.id != id }
        Task { await loadPreferences() }
    }

    /// A built-in flow back to how Quai ships it, also one this iPhone deleted.
    func resetFlow(_ id: String) async throws -> Components.Schemas.Flow {
        let shipped = try await requiredClient().resetFlow(path: .init(id: id)).ok.body.json
        flows = flows.map { FlowEditing.keeping(shipped, in: $0) }
        Task { await loadPreferences() }
        return shipped
    }

    /// Plays the flow's steps on this iPhone: about half a minute.
    func testFlow(_ id: String) async throws {
        _ = try await requiredClient().testFlow(path: .init(id: id)).noContent
    }
}
