import Foundation
import Observation

/// A screen opening a site: which sites wait for an address that answers. A second ask for the same site does nothing.
@MainActor @Observable
final class SiteOpening {
    private var ids: Set<String> = []

    func isOpening(_ id: String) -> Bool { ids.contains(id) }

    func open(
        _ id: String,
        finding: @escaping @MainActor () async -> URL?,
        open: @escaping @MainActor (URL) -> Void
    ) async {
        guard !ids.contains(id) else { return }
        ids.insert(id)
        defer { ids.remove(id) }
        if let site = await finding() { open(site) }
    }
}
