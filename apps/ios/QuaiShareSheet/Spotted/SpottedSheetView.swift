import SwiftUI

/// A link sent to Spotarr from Quai's share sheet: the link, Identifying, then the titles spotted, each In library or
/// with Add (or Request), which opens it in Quai. Its Share is read again until its Identification ends
/// (GLOSSARY: Follow); Open in Quai opens the Share's page.
struct SpottedSheetView: View {
    let link: URL
    let session: ServerSession
    /// Opens Quai on one of its links.
    let open: @MainActor (URL) -> Void
    @State private var shown = SpottedSheet.identifying
    /// The Share's page in Quai, once Spotarr took the link.
    @State private var page: URL?
    /// This iPhone requests through Seerr (Add or request): Request, else Add.
    @State private var requests = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(link.absoluteString)
                .font(.footnote)
                .foregroundStyle(Palette.secondaryText)
                .lineLimit(2)
            if let line = shown.line {
                HStack(spacing: 10) {
                    if shown == .identifying { ProgressView() }
                    Text(line)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if case let .titles(titles) = shown {
                ScrollView {
                    VStack(spacing: 8) {
                        ForEach(titles, id: \.self) { title in
                            SpottedSheetRow(title: title, requests: requests, open: open)
                        }
                    }
                }
                .scrollIndicators(.hidden)
            }
            if let page {
                Button("Open in Quai") { open(page) }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("share-sheet-open")
            }
        }
        .task { await send() }
    }

    /// Sends the link, then follows its Share. The sheet closed, this stops: Quai Home's notification takes over.
    private func send() async {
        do {
            let client = try await session.connect().client
            // Spotarr takes 2000 characters at most.
            let sent = String(link.absoluteString.prefix(2000))
            let share = try await client.sendShare(body: .json(.init(url: sent))).ok.body.json
            let preferences = try? await client.getPreferences().ok.body.json
            requests = preferences?.seerrUserId != nil
            page = ShareLink.url(id: share.id, source: share.source)
            shown = SpottedSheet(share)
            while shown == .identifying {
                try await Task.sleep(for: SpottedFollow.period)
                // A read that fails keeps the sheet as it is: the next one tries again.
                if let read = try? await client.getShare(path: .init(id: share.id)).ok.body.json {
                    shown = SpottedSheet(read)
                }
            }
        } catch where error.isCancellation {
            return
        } catch {
            shown = SpottedSheet(failure: error)
        }
    }
}

/// A spotted title in the share sheet: its poster, its name and year, then In library or its Add (or Request) button.
private struct SpottedSheetRow: View {
    let title: Components.Schemas.SearchResult
    let requests: Bool
    let open: @MainActor (URL) -> Void

    var body: some View {
        HStack(spacing: 12) {
            // A row's thumbnail (w185): the sheet keeps to an extension's memory.
            AsyncImage(url: PosterSize.small.url(title.posterUrl)) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Palette.poster
            }
            .frame(width: 40, height: 60)
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title.title)
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                if let year = title.year {
                    Text(verbatim: String(year))
                        .font(.caption)
                        .foregroundStyle(Palette.secondaryText)
                }
            }
            Spacer(minLength: 8)
            offer
        }
        .padding(10)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    @ViewBuilder private var offer: some View {
        switch SpottedSheet.offer(for: title) {
        case .inLibrary:
            Text("In library")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Palette.ok)
        case let .add(link):
            Button(RequestButton.request.label(requests: requests)) { open(link) }
                .buttonStyle(.bordered)
        case .nothing:
            EmptyView()
        }
    }
}
