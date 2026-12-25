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
        SpottedSheetContent(link: link, shown: shown, page: page, requests: requests, open: open)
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
            var missed = 0
            while shown == .identifying {
                try await Task.sleep(for: SpottedFollow.period)
                do {
                    shown = try await SpottedSheet(client.getShare(path: .init(id: share.id)).ok.body.json)
                    missed = 0
                } catch where error.isCancellation {
                    return
                } catch {
                    missed += 1
                    shown = SpottedSheet(missed: missed, error: error) ?? shown
                }
            }
        } catch where error.isCancellation {
            return
        } catch {
            shown = SpottedSheet(failure: error)
        }
    }
}

/// What Spotted's sheet shows of a link, on plain values: its card, or its titles, then Open in Quai.
struct SpottedSheetContent: View {
    let link: URL
    let shown: SpottedSheet
    /// The Share's page in Quai; nil until Spotarr took the link.
    let page: URL?
    let requests: Bool
    let open: @MainActor (URL) -> Void

    var body: some View {
        VStack(spacing: 18) {
            if let line = shown.line {
                SpottedSheetCard(line: line, link: link, identifying: shown == .identifying)
            }
            if case let .titles(titles) = shown {
                // As tall as its titles; more than the screen holds, they scroll.
                ViewThatFits(in: .vertical) {
                    rows(titles)
                    ScrollView { rows(titles) }.scrollIndicators(.hidden)
                }
            }
            if let page {
                Button { open(page) } label: {
                    Text("Open in Quai")
                        .font(.body.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(Palette.tile, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .accessibilityIdentifier("share-sheet-open")
            }
        }
    }

    private func rows(_ titles: [Components.Schemas.SearchResult]) -> some View {
        VStack(spacing: 14) {
            ForEach(titles, id: \.self) { title in
                SpottedSheetRow(title: title, sharePage: page, requests: requests, open: open)
            }
        }
    }
}

/// The link sent to Spotarr, as a card: where it stands in one line, the link under it, and a bar that runs while it is
/// identified.
private struct SpottedSheetCard: View {
    let line: String
    let link: URL
    let identifying: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Image(systemName: "link")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Palette.accent)
                    .frame(width: 44, height: 44)
                    .background(Palette.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(line)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(verbatim: SpottedSheet.shown(link))
                        .font(.footnote)
                        .foregroundStyle(Palette.secondaryText)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            if identifying { IdentifyingBar() }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// A bar that runs from one side to the other for as long as it shows; with Reduce Motion it stays still.
private struct IdentifyingBar: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var across = false

    var body: some View {
        GeometryReader { box in
            Capsule()
                .fill(Palette.accent)
                .frame(width: box.size.width * 0.4)
                .offset(x: box.size.width * start)
        }
        .frame(height: 4)
        .background(Palette.track)
        .clipShape(Capsule())
        .accessibilityHidden(true)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1.4).repeatForever(autoreverses: false)) { across = true }
        }
    }

    /// Where the bar starts, as a share of the track: in the middle when still, else from before it to past it.
    private var start: Double {
        if reduceMotion { return 0.3 }
        return across ? 1 : -0.4
    }
}

/// A spotted title in the share sheet: its poster, its name and facts, then In library or its Add (or Request) button.
private struct SpottedSheetRow: View {
    let title: Components.Schemas.SearchResult
    /// The Share's page in Quai, for a title no Title link names.
    let sharePage: URL?
    let requests: Bool
    let open: @MainActor (URL) -> Void

    var body: some View {
        HStack(spacing: 14) {
            AsyncImage(url: PosterSize.small.url(title.posterUrl)) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Palette.poster
            }
            .frame(width: 56, height: 84)
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title.title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                Text(verbatim: SpottedSheet.facts(of: title))
                    .font(.footnote)
                    .foregroundStyle(Palette.secondaryText)
            }
            Spacer(minLength: 8)
            offer
        }
    }

    @ViewBuilder private var offer: some View {
        switch SpottedSheet.offer(for: title, sharePage: sharePage) {
        case .inLibrary:
            Text("In library")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Palette.ok)
        case let .add(link):
            Button(RequestButton.request.label(requests: requests)) { open(link) }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .foregroundStyle(Palette.onAccent)
        case .nothing:
            EmptyView()
        }
    }
}
