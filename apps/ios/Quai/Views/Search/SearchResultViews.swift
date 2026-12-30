import SwiftUI

/// One title found: its poster, what it is, and where it stands or the Add (or Request) button.
struct SearchResultRow: View {
    @Environment(Connection.self) private var connection
    let result: SearchResult
    let state: TitleState
    let busy: Bool
    /// Why it is listed: For you's "Because you watched Dune".
    var note: String?
    let request: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            SearchResultPoster(result: result)
            VStack(alignment: .leading, spacing: 3) {
                Text(result.title)
                    .font(.system(.callout, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text([result.facts, Rating.label(result.rating)].compactMap(\.self).joined(separator: " · "))
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                if let note {
                    Text(note)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                        .lineLimit(2)
                } else if let overview = result.overview {
                    Text(overview)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                        .lineLimit(2)
                }
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 8)
            // As wide as its label: FixButtonStyle fills the width it's given, and in a row it took
            // as much as the title and its line, cutting them.
            trailing.fixedSize()
        }
        .padding(12)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }

    /// This iPhone requests through Seerr: Request, else Add.
    private var requests: Bool { connection.requestsThroughSeerr }

    @ViewBuilder private var trailing: some View {
        if busy {
            ProgressView()
        } else {
            switch result.button(state, requests: requests) {
            case .request:
                Button(RequestButton.request.label(requests: requests), action: request).buttonStyle(FixButtonStyle())
            case .moreSeasons:
                Button(RequestButton.moreSeasons.label(requests: requests, short: true), action: request)
                    .buttonStyle(FixButtonStyle(prominent: false))
                    .accessibilityLabel(RequestButton.moreSeasons.label(requests: requests))
            case nil:
                if let badge = state.badge {
                    Badge(text: badge.text, fill: badge.color.opacity(0.18), color: badge.color)
                }
            }
        }
    }
}

/// A title's small poster at the start of its row, its kind's symbol when it has none.
struct SearchResultPoster: View {
    let result: SearchResult

    var body: some View {
        PosterThumbnail(url: PosterSize.small.url(result.posterUrl)) {
            SymbolSquare(systemImage: result.kind.symbol, color: Palette.requests, size: 52)
        }
        .frame(width: 52, height: 78)
    }
}

/// A title the library doesn't have (GLOSSARY: Title preview): what Radarr or Sonarr say of it, the
/// Add (or Request) button, and, with Seerr, its collection and its title info (Cast & Crew, Where to watch,
/// Recommendations, Studios).
struct SearchResultDetail: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    let result: SearchResult
    let state: TitleState
    /// What adding or requesting from this page just did.
    var notice: String?
    var noticeTitle = String(localized: "Added")
    /// Set on a page pushed in a title's sheet: closes the sheet.
    var closeSheet: (() -> Void)?
    let request: () -> Void
    /// Its collection says it was added or requested: from the collection's own screen, over this page.
    var placed: (TitleState) -> Void = { _ in }
    @Environment(\.openURL) private var openURL
    @State private var info: TitleInfo?

    private var shortcuts: [TitleShortcut] {
        info?.trailer.map { trailer in [.trailer { openURL(trailer) }] } ?? []
    }

    private var stateLine: (text: String, color: Color) {
        state.badge ?? (String(localized: "Not in library"), Palette.secondaryText)
    }

    var body: some View {
        TitlePage(
            poster: result.posterUrl,
            title: result.title,
            facts: [result.pageFacts, Rating.label(info?.rating ?? result.rating)].compactMap(\.self).joined(separator: " · "),
            genres: result.genres.flatMap { $0.isEmpty ? nil : $0.prefix(3).joined(separator: ", ") },
            status: stateLine,
            shortcuts: shortcuts,
            close: closeSheet == nil ? { dismiss() } : nil
        ) {
            if let notice {
                MessageTile(title: noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
            }
            if let button = result.button(state, requests: connection.requestsThroughSeerr) {
                Button(button.label(requests: connection.requestsThroughSeerr), action: request)
                    .buttonStyle(PillButtonStyle())
            }
        } details: {
            StoryCard(overview: result.overview)
            if let info {
                if let collection = info.collection {
                    CollectionTile(collection: collection, open: result.tmdbId) { found in
                        if state == .requestable, found != .requestable { placed(found) }
                    }
                }
                TitleInfoSections(info: info)
            }
        }
        .posterBackdrop(PosterSize.grid.url(result.posterUrl))
        .pushedInTitleSheet(closeSheet, shortcuts: shortcuts)
        .task(id: result.id) {
            guard connection.reaches(.seerr), let tmdbId = result.tmdbId else { return }
            info = try? await connection.titleInfo(result.kind, tmdbId: tmdbId)
        }
    }
}
