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

    /// Requests as the Seerr user `userId` from now on (nil: adds via Radarr & Sonarr). Shown at
    /// once; back to the one before when the server didn't save it.
    func chooseRequester(_ userId: Int?) async throws {
        guard var next = devicePreferences, next.seerrUserId != userId else { return }
        let before = next.seerrUserId
        next.seerrUserId = userId
        do {
            try await save(next)
        } catch {
            if devicePreferences?.seerrUserId == userId { devicePreferences?.seerrUserId = before }
            throw error
        }
    }

    /// Settings offers Add or request: Quai Home reaches Seerr, and Seerr listed its users or this
    /// iPhone already requests through it. A chosen requester stays in view while Seerr doesn't
    /// answer, since requests still go through Seerr and the iPhone must be able to undo it.
    var offersRequester: Bool {
        reaches(.seerr) && (seerrUsers?.status == .ok || devicePreferences?.seerrUserId != nil)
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
