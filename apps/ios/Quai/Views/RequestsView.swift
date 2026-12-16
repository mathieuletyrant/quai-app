import SwiftUI

typealias MediaRequest = Components.Schemas.MediaRequest

extension MediaRequest {
    /// "Julie · Series · Seasons 1, 2 · 4K"
    var facts: String {
        var parts = [requester, kind == .movie ? "Movie" : "Series"]
        if let year { parts.append(String(year)) }
        if !seasons.isEmpty {
            parts.append((seasons.count == 1 ? "Season " : "Seasons ") + seasons.map(String.init).joined(separator: ", "))
        }
        if is4k { parts.append("4K") }
        return parts.joined(separator: " · ")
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

/// Seerr's requests waiting for approval: Approve or Decline each one (Decline asks first).
struct RequestsView: View {
    @Environment(Connection.self) private var connection
    @State private var working: Int?
    @State private var failure: String?

    private var items: [MediaRequest] { connection.requests?.items ?? [] }

    private var summary: String? {
        guard let requests = connection.requests else { return nil }
        return requests.items.isEmpty ? "Nothing waits" : "\(requests.items.count) to approve"
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "Requests", subtitle: summary)
        } content: {
            if let error = connection.requestsError {
                MessageTile(title: "Can't load the requests", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            if let requests = connection.requests, requests.status == .unavailable {
                MessageTile(title: silentTitle(requests), message: "Pull to try again.", systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            if connection.awaits(connection.requests, failure: connection.requestsError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if connection.requests?.status == .ok, items.isEmpty {
                MessageTile(
                    title: "All answered",
                    message: "No request waits for your approval.",
                    systemImage: "checkmark.seal.fill",
                    color: Palette.ok
                )
            }
            ForEach(items, id: \.id) { request in
                RequestCard(
                    request: request,
                    busy: working == request.id,
                    approve: { run(request) { try await connection.approve(request) } },
                    decline: { run(request) { try await connection.decline(request) } }
                )
            }
        }
        .refreshable { await connection.loadRequests(now: true) }
        .task { await connection.loadRequests() }
        .alert("Couldn't do it", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
    }

    private func run(_ request: MediaRequest, _ work: @escaping @MainActor () async throws -> Void) {
        working = request.id
        Task {
            do { try await Felt.result(await work()) } catch { failure = error.message(replacing: failure) }
            working = nil
        }
    }

    /// Seerr silent keeps the requests it listed: the tile says since when.
    private func silentTitle(_ requests: Components.Schemas.MediaRequests) -> String {
        guard let since = requests.unavailableSince else { return "Seerr didn't answer" }
        let time = Date(timeIntervalSince1970: since).formatted(date: .omitted, time: .shortened)
        return "Seerr didn't answer since \(time)"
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
            HStack(alignment: .top, spacing: 12) {
                RequestPoster(request: request)
                VStack(alignment: .leading, spacing: 3) {
                    Text(request.title)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(request.facts)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                if busy { ProgressView() }
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: 8) {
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
