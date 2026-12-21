import Foundation
import OpenAPIRuntime

// This iPhone's preferences: the Home's tiles, its notifications, the Seerr user it requests as.
extension Connection {
    /// Whether this Quai Home keeps an iPhone's boards: one from before would drop a second board at the next read.
    var keepsBoards: Bool { WhatsNew.home(health?.version, has: WhatsNew.boardsHome) }

    func preferences() async throws -> Components.Schemas.DevicePreferences {
        try await reading { try await $0.getPreferences().ok.body.json }
    }

    func save(_ preferences: Components.Schemas.DevicePreferences) async throws {
        // The Home follows at once; a failed save is said where it was made.
        homeLayout = HomeLayout(preferences.homeTiles)
        devicePreferences = preferences
        preferencesSaves += 1
        _ = try await requiredClient().savePreferences(body: .json(preferences)).ok
    }

    /// This iPhone's preferences (the Home's tiles, its notifications) and its flows; a failure
    /// keeps what was shown. Read with the Home, so Settings shows its Flows at once instead of
    /// an empty list that fills a moment later.
    func loadPreferences() async {
        async let listed = try? await listFlows()
        try? await readPreferences()
        if let read = await listed { flows = read }
    }

    /// Reads this iPhone's preferences again, kept in `devicePreferences`; a save made meanwhile
    /// wins over what was read.
    func readPreferences() async throws {
        let saves = preferencesSaves
        let read = try await preferences()
        guard saves == preferencesSaves else { return }
        homeLayout = HomeLayout(read.homeTiles)
        devicePreferences = read
    }
}
