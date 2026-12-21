import SwiftUI

typealias Fix = Components.Schemas.Fix

/// What a card opens over the list.
private enum FixSheet: Identifiable {
    case importing(Fix)
    case monitoring(Fix)

    var id: String {
        switch self {
        case let .importing(fix): "import-\(fix.id)"
        case let .monitoring(fix): "monitor-\(fix.id)"
        }
    }
}

/// The To fix screen: one card per problem, each with its one-tap fixes; under them, those let go
/// that can still be kept.
struct FixesView: View {
    @Environment(Connection.self) private var connection
    @State private var sheet: FixSheet?
    @State private var interactive: InteractiveSearch?
    @State private var toDelete: TitleToDelete?
    @State private var working: String?
    @State private var failure: String?

    private var items: [Fix] { connection.fixes?.items ?? [] }

    private var summary: String? {
        guard let fixes = connection.fixes else { return nil }
        if fixes.items.isEmpty { return "Nothing to fix" }
        return "\(fixes.items.count) to fix · each settled in one tap"
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "To fix", subtitle: summary)
        } content: {
            if let error = connection.fixesError {
                MessageTile.failure("Can't load the list", error)
            }
            if let fixes = connection.fixes, !fixes.unavailable.isEmpty {
                ScreenNote(unavailableNote(fixes.unavailable, since: fixes.unavailableSince ?? []))
            }
            if connection.awaits(connection.fixes, failure: connection.fixesError) {
                ScreenLoading()
            } else if connection.fixes != nil, items.isEmpty {
                MessageTile(
                    title: "All clear",
                    message: "Nothing to fix.",
                    systemImage: "checkmark.seal.fill",
                    color: Palette.ok
                )
            }
            ForEach(items) { fix in
                FixCard(fix: fix, busy: working == fix.id) { action in perform(action, on: fix) }
            }
            if let letGo = connection.fixes?.letGo, !letGo.isEmpty {
                letGoMenu(letGo)
            }
        }
        .refreshable { await connection.loadFixes(now: true) }
        .task { await connection.loadFixes() }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case let .importing(fix):
                ImportSheet(fix: fix)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            case let .monitoring(fix):
                MonitorSheet(fix: fix)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
        }
        .interactiveSearchPage($interactive)
        .deleteTitleSheet($toDelete)
        .failureAlert("Couldn't fix it", failure: $failure)
    }

    private func perform(_ action: FixCardAction, on fix: Fix) {
        switch action {
        case .keep: run(fix) { try await connection.keep(fix) }
        case .monitor:
            // A series asks which seasons; a movie is monitored at once.
            if let seasons = fix.seasons, !seasons.isEmpty {
                sheet = .monitoring(fix)
            } else {
                run(fix) { try await connection.monitor(fix, seasons: nil) }
            }
        case .delete: delete(fix)
        case .letGo: run(fix) { try await connection.letGo(fix) }
        case let .ignoreAndWait(days): run(fix) { try await connection.ignoreAndWait(fix, days: days) }
        case .searchReleases: interactive = connection.interactiveSearch(for: fix)
        case .importAnyway: sheet = .importing(fix)
        case let .remove(blocklist): run(fix) { try await connection.removeDownload(fix, blocklist: blocklist) }
        case .disable, .enable: switchIndexer(action, of: fix)
        }
    }

    /// "2 let go", under the list, as For you's titles set aside: each kept after all from its menu.
    private func letGoMenu(_ letGo: [Fix]) -> some View {
        Menu {
            Section("Keep") {
                ForEach(letGo) { fix in
                    Button(fix.title, systemImage: "arrow.uturn.backward") { run(fix) { try await connection.keep(fix) } }
                }
            }
        } label: {
            Label("\(letGo.count) let go", systemImage: "eye.slash")
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.accent)
                .frame(maxWidth: .infinity)
        }
        .disabled(working != nil)
    }

    /// Delete's confirmation, as on the title's page; an older Quai, which gives no library id, deletes it at once.
    private func delete(_ fix: Fix) {
        if let id = fix.libraryId {
            toDelete = TitleToDelete(id: id, title: fix.title)
        } else {
            run(fix) { try await connection.deleteTitle(fix) }
        }
    }

    /// Low ratio's Disable, Ratio back's Enable: the tracker's indexer in Prowlarr.
    private func switchIndexer(_ action: FixCardAction, of fix: Fix) {
        if case .disable = action {
            run(fix) { try await connection.disable(fix) }
        } else {
            run(fix) { try await connection.enable(fix) }
        }
    }

    private func run(_ fix: Fix, _ work: @escaping @MainActor () async throws -> Void) {
        working = fix.id
        Task {
            do { try await Felt.result(await work()) } catch { failure = error.message(replacing: failure) }
            working = nil
        }
    }

    /// A silent service keeps the problems it had: the note says since when it is silent.
    private func unavailableNote(_ services: [Components.Schemas.FixService], since: [Components.Schemas.UnavailableSince]) -> String {
        services.map { service in
            guard let at = since.first(where: { $0.service == service })?.since else {
                return "\(service.name) didn't answer: its problems may be missing. Pull to try again."
            }
            let time = Date(timeIntervalSince1970: at).formatted(date: .omitted, time: .shortened)
            return "\(service.name) didn't answer since \(time): its problems are as they were then. Pull to try again."
        }
        .joined(separator: "\n")
    }
}
