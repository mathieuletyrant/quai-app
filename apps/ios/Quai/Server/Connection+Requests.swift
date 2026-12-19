import Foundation
import OpenAPIRuntime

// Seerr's requests: those waiting for approval, and the Seerr user this iPhone requests as.
extension Connection {
    /// The requests waiting, as Quai Home last worked them out (every 2 minutes, and after each
    /// decision); `now` (a pull) has Seerr read anew.
    func loadRequests(now: Bool = false) async {
        await read(\.requests, failure: \.requestsError) {
            try await $0.listRequests(query: .init(read: now ? .now : nil, unavailable: .since)).ok.body.json
        }
    }

    /// Approves the request in Seerr: Radarr or Sonarr take it from there.
    func approve(_ request: Components.Schemas.MediaRequest) async throws {
        _ = try await requiredClient().approveRequest(path: .init(id: String(request.id))).noContent
        await didDecide(request)
    }

    func decline(_ request: Components.Schemas.MediaRequest) async throws {
        _ = try await requiredClient().declineRequest(path: .init(id: String(request.id))).noContent
        await didDecide(request)
    }

    /// Whether this iPhone requests through Seerr, as the user chosen in Settings → Add or request;
    /// otherwise it adds titles straight to Radarr and Sonarr.
    var requestsThroughSeerr: Bool { devicePreferences?.seerrUserId != nil }

    /// The Seerr user this iPhone requests as, by name: nil while it adds directly, or until the
    /// users are read.
    var requesterName: String? {
        guard let id = devicePreferences?.seerrUserId else { return nil }
        return seerrUsers?.items.first { $0.id == id }?.name
    }

    /// Seerr's users, for Settings → Add or request.
    /// Reads the Seerr users again, kept in `seerrUsers`.
    func loadSeerrUsers() async throws {
        seerrUsers = try await reading { try await $0.listSeerrUsers().ok.body.json }
    }

    /// Drops the decided request at once, then reads the list again.
    private func didDecide(_ request: Components.Schemas.MediaRequest) async {
        if let current = requests {
            requests = .init(items: current.items.filter { $0.id != request.id }, status: current.status, unavailableSince: current.unavailableSince)
        }
        await loadRequests()
    }
}
