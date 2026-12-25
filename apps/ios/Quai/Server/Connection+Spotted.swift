import Foundation
import OpenAPIRuntime

// Spotted (GLOSSARY): what Spotarr found behind the links the home sent it.
extension Connection {
    /// Whether the home has Spotarr, as the alerts say; false until known, so a home without it never shows Spotted.
    var offersSpotted: Bool { alerts?.services?.contains(.spotarr) ?? false }

    /// Spotarr's whole history, read when Spotted or the Home asks: Quai Home keeps none of it.
    func loadSpotted() async {
        await read(\.spotted) { try await $0.listSpotted().ok.body.json }
    }

    /// Spotted for the Home's tile, only in a home with Spotarr: the alerts say so, read first when the Home hasn't yet.
    func loadSpottedForHome() async {
        if alerts == nil { await loadAlerts() }
        if offersSpotted { await loadSpotted() }
    }

    /// A Share in full, for its page.
    func share(_ id: String) async throws -> Components.Schemas.Share {
        try await reading { try await $0.getShare(path: .init(id: id)).ok.body.json }
    }

    /// Sends Spotarr a link: its Share shows in Spotted at once, its Identification on its way.
    func sendShare(_ link: String) async throws -> Components.Schemas.Share {
        let share = try await requiredClient().sendShare(body: .json(.init(url: link))).ok.body.json
        await loadSpotted()
        return share
    }

    /// Starts a Share's Identification again, with a Hint and an effort when given.
    func retry(_ id: String, hint: String?, effort: Components.Schemas.IdentificationEffort?) async throws -> Components.Schemas.Share {
        let share = try await requiredClient()
            .retryIdentification(path: .init(id: id), body: .json(.init(hint: hint, effort: effort))).ok.body.json
        await loadSpotted()
        return share
    }

    /// Deletes a Share in Spotarr, for every iPhone of the home.
    func deleteShare(_ id: String) async throws {
        _ = try await requiredClient().deleteShare(path: .init(id: id)).noContent
        await loadSpotted()
    }
}
