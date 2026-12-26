import SwiftUI

typealias MediaRequest = Components.Schemas.MediaRequest

extension MediaRequest {
    /// "Julie · Series · Seasons 1, 2 · 4K"
    var facts: String {
        var parts = [requester, kind == .movie ? String(localized: "Movie") : String(localized: "Series")]
        if let year { parts.append(String(year)) }
        if !seasons.isEmpty {
            let numbers = seasons.map(String.init).joined(separator: ", ")
            parts.append(seasons.count == 1 ? String(localized: "Season \(numbers)") : String(localized: "Seasons \(numbers)"))
        }
        if is4k { parts.append("4K") }
        return parts.joined(separator: " · ")
    }

    /// The title it asked for, as Radarr or Sonarr has it once it is approved: found as a search
    /// result is, by its TMDB id. Nil while Seerr hasn't sent it there, or for one it can't name.
    func title(in library: Components.Schemas.Library?) -> LibraryItem? {
        guard let tmdbId else { return nil }
        return SearchResult(kind: kind, tmdbId: tmdbId, title: title, state: .requested).match(in: library)
    }

    /// Why an approved request's page can't open yet: Seerr adds the title a moment after its approval.
    var notInLibraryYet: String {
        let service = kind == .movie ? "Radarr" : "Sonarr"
        return String(localized: "Seerr hasn't sent \(title) to \(service) yet. Try again in a moment.")
    }
}

/// A request's poster; a symbol on its square without one.
struct RequestPoster: View {
    let request: MediaRequest
    var width: CGFloat = 52

    var body: some View {
        PosterThumbnail(url: PosterSize.small.url(request.posterUrl), width: width, cornerRadius: width * 0.2) {
            SymbolSquare(systemImage: request.kind == .movie ? "film" : "tv", color: Palette.requests, size: width)
        }
        .frame(width: width, height: width * 1.5)
    }
}

/// Seerr's requests waiting for approval: Approve or Decline each one (Decline asks first). One
/// approved here stays under them until the screen is left, to open its title's page.
struct RequestsView: View {
    @Environment(Connection.self) private var connection
    @State private var asking = Asking()
    /// The approved request whose title is looked for in the library, and why it isn't there.
    @State private var opening: Int?
    @State private var notInLibrary: String?
    /// The requests approved on this screen, the latest first.
    @State private var approved: [MediaRequest]
    @State private var opened: LibraryItem?

    /// `approved`: requests already approved, for a screenshot.
    init(approved: [MediaRequest] = []) {
        _approved = State(initialValue: approved)
    }

    private var items: [MediaRequest] { connection.requests?.items ?? [] }

    private var summary: String? {
        guard let requests = connection.requests else { return nil }
        return requests.items.isEmpty ? String(localized: "Nothing waits") : String(localized: "\(requests.items.count) to approve")
    }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Requests"), subtitle: summary)
        } content: {
            ReadStates(
                \.requests, failing: String(localized: "Can't load the requests"),
                isEmpty: connection.requests?.status == .ok && items.isEmpty && approved.isEmpty
            ) {
                if let requests = connection.requests, requests.status == .unavailable {
                    MessageTile.failure(silentTitle(requests), String(localized: "Pull to try again."))
                }
            } empty: {
                MessageTile(
                    title: String(localized: "All answered"),
                    message: String(localized: "No request waits for your approval."),
                    systemImage: "checkmark.seal.fill",
                    color: Palette.ok
                )
            }
            ForEach(items, id: \.id) { request in
                RequestCard(
                    request: request,
                    busy: asking.isWaiting(for: request.id),
                    approve: {
                        run(request) {
                            try await connection.approve(request)
                            approved.insert(request, at: 0)
                        }
                    },
                    decline: { run(request) { try await connection.decline(request) } }
                )
            }
            ForEach(approved, id: \.id) { request in
                ApprovedCard(request: request, busy: opening == request.id) { open(request) }
            }
        }
        .sheet(item: $opened) { item in
            TitleSheet { TitleDetailView(item: item) }
                .presentationSizing(.page)
        }
        .refreshable { await connection.loadRequests(now: true) }
        .task { await connection.loadRequests() }
        .failureAlert(asking)
        .failureAlert(String(localized: "Not in the library yet"), failure: $notInLibrary)
    }

    private func run(_ request: MediaRequest, _ work: @escaping @MainActor () async throws -> Void) {
        asking.run(request.id, failing: String(localized: "Couldn't do it"), work)
    }

    /// An approved request's title page (Search now and Interactive search are there). The library
    /// is read again when it doesn't have the title: Seerr adds it a moment after the approval.
    private func open(_ request: MediaRequest) {
        if let item = request.title(in: connection.library) {
            opened = item
            return
        }
        opening = request.id
        Task {
            await connection.loadLibrary()
            if let item = request.title(in: connection.library) {
                opened = item
            } else {
                notInLibrary = request.notInLibraryYet
            }
            opening = nil
        }
    }

    /// Seerr silent keeps the requests it listed: the tile says since when.
    private func silentTitle(_ requests: Components.Schemas.MediaRequests) -> String {
        guard let since = requests.unavailableSince else { return String(localized: "Seerr didn't answer") }
        let time = Date(timeIntervalSince1970: since).formatted(date: .omitted, time: .shortened)
        return String(localized: "Seerr didn't answer since \(time)")
    }
}

/// A request's poster, title and facts, as both its cards head them; `approved` says so under them.
private struct RequestHeading: View {
    let request: MediaRequest
    let busy: Bool
    var approved = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            RequestPoster(request: request)
            VStack(alignment: .leading, spacing: 3) {
                Text(request.title)
                    .font(.system(.callout, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(request.facts)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if approved {
                    Badge(text: String(localized: "Approved"), fill: Palette.ok.opacity(0.18), color: Palette.ok)
                        .padding(.top, 3)
                }
            }
            Spacer(minLength: 0)
            if busy { ProgressView() }
        }
        .accessibilityElement(children: .combine)
    }
}

/// A request approved on this screen: Open goes to its title's page.
private struct ApprovedCard: View {
    let request: MediaRequest
    let busy: Bool
    let open: () -> Void

    var body: some View {
        Card(spacing: 12) {
            RequestHeading(request: request, busy: busy, approved: true)
            ButtonRow {
                Button("Open", action: open)
                    .buttonStyle(FixButtonStyle(prominent: false))
                    .accessibilityIdentifier("open-approved-\(request.id)")
            }
            .disabled(busy)
        }
    }
}

private struct RequestCard: View {
    let request: MediaRequest
    let busy: Bool
    let approve: () -> Void
    let decline: () -> Void
    @State private var confirmingDecline = false

    var body: some View {
        Card(spacing: 12) {
            RequestHeading(request: request, busy: busy)
            ButtonRow {
                Button("Approve", action: approve).buttonStyle(FixButtonStyle())
                // On the button itself: on iOS 26 the dialog is a popover pointing at the view it hangs on.
                Button("Decline") { confirmingDecline = true }
                    .buttonStyle(FixButtonStyle(prominent: false))
                    .confirmationDialog("Decline this request?", isPresented: $confirmingDecline, titleVisibility: .visible) {
                        Button("Decline", role: .destructive, action: decline)
                        Button("Cancel", role: .cancel) {}
                    } message: {
                        Text("\(request.requester) will be told.")
                    }
            }
            .disabled(busy)
        }
    }
}
