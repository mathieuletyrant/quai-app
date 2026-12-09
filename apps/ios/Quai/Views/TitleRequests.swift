import SwiftUI

/// Requesting titles Seerr knows, wherever they are listed (Search, For you): what a request just
/// changed until the list is read again, the title being sent, the pages a tap opens, what came of it.
@MainActor @Observable
final class TitleRequests {
    /// What a request just changed, until the list is read again.
    var states: [String: TitleState] = [:]
    private(set) var working: String?
    var choosingSeasons: SearchResult?
    /// A title tapped that Radarr or Sonarr has: its library page.
    var opened: LibraryItem?
    /// A title tapped that isn't in the library yet: what Seerr says of it.
    var previewing: SearchResult?
    /// Requested from that preview: asked once its sheet is gone, so the season picker can open.
    var requestAfterPreview: SearchResult?
    var notice: String?
    var failure: String?
    /// Once a title is requested (For you reads its ideas again).
    @ObservationIgnored var requested: @MainActor (SearchResult) async -> Void = { _ in }

    func state(of result: SearchResult) -> TitleState { states[result.id] ?? result.state }

    func isWorking(on result: SearchResult) -> Bool { working == result.id }

    /// Its library page when Radarr or Sonarr has it, Seerr's details otherwise. A title Seerr says
    /// is requested or there may have reached the library since it was read: read it again first.
    func open(_ result: SearchResult, in connection: Connection) {
        if let item = result.match(in: connection.library) {
            opened = item
            return
        }
        guard state(of: result) != .requestable else {
            previewing = result
            return
        }
        Task {
            await connection.loadLibrary()
            if let item = result.match(in: connection.library) { opened = item } else { previewing = result }
        }
    }

    /// A movie is requested at once; a series asks which seasons first.
    func request(_ result: SearchResult, in connection: Connection) {
        if result.kind == .series {
            choosingSeasons = result
        } else {
            send(result, seasons: [], in: connection)
        }
    }

    func send(_ result: SearchResult, seasons: [Int], in connection: Connection) {
        working = result.id
        notice = nil
        Task {
            do {
                let created = try await connection.request(result, seasons: seasons)
                states[result.id] = .requested
                notice = created.status == .approved
                    ? "\(result.title) is on its way."
                    : "\(result.title) waits for approval in Seerr."
                await connection.loadLibrary()
                await requested(result)
            } catch {
                failure = error.message(replacing: failure)
            }
            working = nil
        }
    }
}

extension View {
    /// The pages `requests` opens: a title's library page, Seerr's page of one that isn't there,
    /// the season picker; and why a request failed.
    func titleRequests(_ requests: TitleRequests) -> some View {
        modifier(TitleRequestSheets(requests: requests))
    }
}

private struct TitleRequestSheets: ViewModifier {
    @Environment(Connection.self) private var connection
    @Bindable var requests: TitleRequests

    func body(content: Content) -> some View {
        content
            .sheet(item: $requests.opened) { item in
                TitleSheet { TitleDetailView(item: item) }
            }
            .sheet(item: $requests.previewing, onDismiss: {
                guard let result = requests.requestAfterPreview else { return }
                requests.requestAfterPreview = nil
                requests.request(result, in: connection)
            }, content: { result in
                TitleSheet {
                    SearchResultDetail(result: result, state: requests.state(of: result)) {
                        requests.requestAfterPreview = result
                        requests.previewing = nil
                    }
                }
            })
            .sheet(item: $requests.choosingSeasons) { series in
                SeasonPicker(result: series) { seasons in requests.send(series, seasons: seasons, in: connection) }
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .alert("Couldn't request it", isPresented: Binding(get: { requests.failure != nil }, set: { if !$0 { requests.failure = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(requests.failure ?? "")
            }
    }
}
