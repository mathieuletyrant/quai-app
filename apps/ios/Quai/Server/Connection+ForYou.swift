import Foundation
import OpenAPIRuntime

// For you (GLOSSARY): ideas of titles to add.
extension Connection {
    /// The ideas as Quai Home last worked them out, or works them out now when they are over an hour old or a title was added since. `now` (a pull)
    /// works them out again.
    func loadSuggestions(now: Bool = false) async {
        await read(\.suggestions) {
            try await $0.listSuggestions(query: .init(read: now ? .now : nil, unavailable: .since)).ok.body.json
        }
    }

    /// Hides an idea for good, on every iPhone of the home: gone from the list at once.
    func hide(_ idea: Components.Schemas.Suggestion) async throws {
        // Gone at once, as the swipe that hid it expects; back with the ideas reread if Quai Home refused.
        suggestions?.items.removeAll { $0.title.id == idea.title.id }
        do {
            _ = try await requiredClient().hideSuggestion(path: .init(id: idea.title.id)).noContent
        } catch {
            await loadSuggestions()
            throw error
        }
        await loadSuggestions()
    }

    /// No idea comes from this title any more, on every iPhone of the home: the ideas, worked out
    /// again without it, read anew.
    func setAside(_ source: Components.Schemas.IdeaSource) async throws {
        _ = try await requiredClient().setAsideIdeaSource(path: .init(id: source.id)).noContent
        await loadSuggestions()
    }

    /// Ideas come from a title set aside again.
    func bringBack(_ source: Components.Schemas.IdeaSource) async throws {
        _ = try await requiredClient().bringBackIdeaSource(path: .init(id: source.id)).noContent
        await loadSuggestions()
    }
}
