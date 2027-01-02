import Foundation
import OpenAPIRuntime

// This iPhone's preferences: the Home's tiles, its notifications, the Seerr user it requests as, the viewers it follows.
extension Connection {
    /// Whether this Quai Home keeps an iPhone's boards: one from before would drop a second board at the next read.
    var keepsBoards: Bool { WhatsNew.home(health?.version, has: WhatsNew.boardsHome) }

    /// Temporary (docs/temporary-code.md): whether this Quai Home keeps what an iPhone took off a tile.
    var keepsTileChoices: Bool { WhatsNew.home(health?.version, has: WhatsNew.tileChoicesHome) }

    func preferences() async throws -> Components.Schemas.DevicePreferences {
        try await reading { try await $0.getPreferences().ok.body.json }
    }

    func save(_ preferences: Components.Schemas.DevicePreferences) async throws {
        // The Home follows at once; a failed save is said where it was made.
        homeLayout = HomeLayout(preferences.homeTiles)
        devicePreferences = preferences
        try await preferencesSave.save { _ = try await self.requiredClient().savePreferences(body: .json(preferences)).ok }
        // Quai Home has them: the next launch opens on these tiles.
        remember(preferences, of: \.devicePreferences)
    }

    /// This iPhone's preferences (the Home's tiles, its notifications) and its flows; a failure
    /// keeps what was shown. Read with the Home, so Settings shows its Flows at once instead of
    /// an empty list that fills a moment later.
    func loadPreferences() async {
        // A save, reset or deletion may finish while the older list is on its way.
        let before = flows
        async let listed = try? await listFlows()
        try? await readPreferences()
        if let read = await listed, flows == before { flows = read }
    }

    /// Reads this iPhone's preferences again, kept in `devicePreferences`; a save made meanwhile
    /// wins over what was read.
    func readPreferences() async throws {
        guard let read = try await preferencesSave.read({ try await preferences() }) else { return }
        homeLayout = HomeLayout(read.homeTiles)
        devicePreferences = read
        didRead(\.devicePreferences)
        remember(read, of: \.devicePreferences)
    }

    /// Temporary (docs/temporary-code.md): Settings offers Viewers on a Quai Home that keeps them for
    /// the whole iPhone, before a playback flow chose its own. The home has a media server.
    /// False until its services are known.
    var offersViewers: Bool { Self.offersViewers(home: health?.version, services: alerts?.services) }

    nonisolated static func offersViewers(home version: String?, services: [Components.Schemas.Service]?) -> Bool {
        let servers: [Components.Schemas.Service] = [.jellyfin, .plex, .silo]
        return WhatsNew.home(version, has: WhatsNew.viewersHome) && servers.contains { services?.contains($0) ?? false }
    }

    /// The viewers this iPhone follows: everyone until it names some.
    var followedViewers: Components.Schemas.FollowedViewers { devicePreferences?.viewers ?? .everyone }

    /// Reads the viewers the home's media servers name again, kept in `viewers`.
    func loadViewers() async throws {
        viewers = try await reading { try await $0.listViewers().ok.body.json }
    }

    /// Follows these viewers from now on. Shown at once; back to those before when the server didn't
    /// save it. What plays is read again: a playback no longer followed leaves the Live bar at once.
    func follow(_ viewers: Components.Schemas.FollowedViewers) async throws {
        guard var next = devicePreferences, followedViewers != viewers else { return }
        let before = next.viewers
        next.viewers = viewers
        do {
            try await save(next)
        } catch {
            if devicePreferences?.viewers == viewers { devicePreferences?.viewers = before }
            throw error
        }
        await refresh()
    }
}
