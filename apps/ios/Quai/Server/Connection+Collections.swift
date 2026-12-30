import Foundation
import OpenAPIRuntime

// The home's collections with a movie missing (GLOSSARY: Collection), for their tile.
extension Connection {
    /// Temporary (docs/temporary-code.md): whether this Quai Home lists them. One from before isn't asked, and the tile isn't offered.
    var readsCollections: Bool { WhatsNew.home(health?.version, has: WhatsNew.collectionsHome) }

    /// As Quai Home last worked them out; `now` (a pull), the library and the requests read anew.
    func loadCollections(now: Bool = false) async {
        if health == nil { await loadHealth() }
        guard readsCollections else { return }
        await read(\.collections) {
            try await $0.listIncompleteCollections(query: .init(read: now ? .now : nil)).ok.body.json
        }
    }
}
