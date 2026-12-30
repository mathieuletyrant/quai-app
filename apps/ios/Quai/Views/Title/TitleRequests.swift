import SwiftUI

/// Adding (or requesting) titles, wherever they are listed (Search, For you): what an add
/// just changed until the list is read again, the title being sent, the pages a tap opens, what came of it.
@MainActor @Observable
final class TitleRequests {
    /// What an add just changed, until the list is read again.
    var states: [String: TitleState] = [:]
    var working: String?
    /// The title to add: the add flow asks the rest (when, a series' seasons, the profile and folder).
    var adding: SearchResult?
    /// Counts the times `close` asked the add flow to put its sheet away.
    var closings = 0
    /// A title tapped that Radarr or Sonarr has: its library page.
    var opened: LibraryItem?
    /// A title tapped that isn't in the library yet: its preview.
    var previewing: SearchResult?
    /// Added from that preview: asked once its sheet is gone, so the add flow can open.
    var requestAfterPreview: SearchResult?
    /// A title just added for an interactive search: its releases, to pick one.
    var picking: InteractiveSearch?
    var notice: String?
    /// "Added", "Requested": the notice's title.
    var noticeTitle = String(localized: "Added")
    /// Once a title is added or requested (For you reads its ideas again).
    @ObservationIgnored var requested: @MainActor (SearchResult) async -> Void = { _ in }

    func state(of result: SearchResult) -> TitleState { states[result.id] ?? result.state }

    /// Whether one of its pages is over the screen that lists the titles: a followed read waits (GLOSSARY: Follow).
    var coversItsScreen: Bool { opened != nil || previewing != nil || adding != nil || picking != nil }

    func isWorking(on result: SearchResult) -> Bool { working == result.id }

    /// Its library page when Radarr or Sonarr has it, its preview otherwise. A title found in the
    /// library, or requested, may have reached it since it was read: read it again first.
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

    /// A link opens another title: no page of the one before stays over it.
    func close() {
        opened = nil
        previewing = nil
        requestAfterPreview = nil
        picking = nil
        adding = nil
        closings += 1
        notice = nil
    }

    /// The add flow takes it: straight to Radarr or Sonarr, or through Seerr (Add or request).
    func request(_ result: SearchResult, in connection: Connection) {
        notice = nil
        adding = result
    }

    /// One added for an interactive search opens its releases at once: nothing is searched until one is picked.
    /// A series with several seasons opens its library page, where each season has its own.
    func added(_ outcome: AddOutcome, in connection: Connection) {
        states[outcome.result.id] = outcome.state
        if let item = outcome.opens, let picks = outcome.picks {
            picking = connection.interactiveSearch(picks.id, title: picks.title, in: item)
        } else if let item = outcome.opens {
            opened = item
        } else {
            noticeTitle = outcome.title
            notice = outcome.notice
        }
        Task { await requested(outcome.result) }
    }
}

extension View {
    /// The pages `requests` opens: a title's library page, the preview of one that isn't there,
    /// the add flow (which says why an add failed).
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
                    .presentationSizing(.page)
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
                    } placed: { requests.states[result.id] = $0 }
                }
                .presentationSizing(.page)
            })
            .addFlow($requests.adding, working: $requests.working, closing: requests.closings) { outcome in
                requests.added(outcome, in: connection)
            }
            .interactiveSearchPage($requests.picking)
    }
}
