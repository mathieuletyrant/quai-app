import SwiftUI

/// A Share to open on its page: its id, and where its link comes from, said until it is read.
struct OpenedShare: Identifiable, Equatable {
    let id: String
    let source: String
}

/// Spotted's cells as this iPhone lays the Library out (posters, small posters or cards): a title opens
/// its page, a Share without a title its own; a long press on a title opens its Share.
struct SpottedCells: View {
    let cells: [SpottedCell]
    let layout: LibraryLayout
    /// What the posters say of their titles.
    var facts = SpottedFacts()
    let open: (SpottedTitle) -> Void
    let openShare: (OpenedShare) -> Void

    var body: some View {
        switch layout {
        case .posters: grid(TitleColumns.posters, spacing: 14)
        case .smallPosters: grid(TitleColumns.smallPosters, spacing: TitleColumns.smallPosterSpacing)
        case .list: grid(TitleColumns.cards, spacing: Metrics.tileSpacing)
        }
    }

    private func grid(_ columns: [GridItem], spacing: CGFloat) -> some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: spacing) {
            ForEach(cells) { cell in
                switch cell {
                case let .share(share):
                    Button { openShare(OpenedShare(id: share.id, source: share.source)) } label: {
                        ShareWithoutTitleCell(share: share, layout: layout)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("spotted-share-\(share.id)")
                case let .title(spotted):
                    Button { open(spotted) } label: {
                        SpottedTitleCell(spotted: spotted, layout: layout, facts: facts)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button("Open the share", systemImage: "link") {
                            openShare(OpenedShare(id: spotted.shareId, source: spotted.source))
                        }
                    }
                    .accessibilityIdentifier("spotted-\(spotted.id)")
                }
            }
        }
        .padding(.top, 4)
    }
}

/// A spotted title in one of the three layouts: its poster with the facts chosen (where its link comes
/// from, how sure Spotarr is when it isn't) and In library when it is, its title, "2 days ago · ★ 7.6".
/// VoiceOver says its title, whether it is in library, and those facts.
struct SpottedTitleCell: View {
    let spotted: SpottedTitle
    let layout: LibraryLayout
    var facts = SpottedFacts()

    private var title: SearchResult { spotted.title }

    var body: some View {
        Group {
            switch layout {
            case .posters: poster
            case .smallPosters: smallPoster
            case .list: card
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spotted.spoken(facts: facts))
    }

    private var poster: some View {
        VStack(alignment: .leading, spacing: 6) {
            Poster(url: PosterSize.grid.url(title.posterUrl), title: title.title, cornerRadius: 12)
                .overlay(alignment: .top) {
                    HStack(alignment: .top, spacing: 4) {
                        factBadges
                        Spacer(minLength: 0)
                        posterBadge
                    }
                    .padding(6)
                }
            Text(title.title)
                .font(.system(.caption, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
            Text(spotted.caption())
                .font(.system(.caption2))
                .foregroundStyle(Palette.tertiaryText)
                .lineLimit(1)
        }
        .largestTextSizeInFixedRoom()
    }

    private var smallPoster: some View {
        Poster(url: PosterSize.grid.url(title.posterUrl), title: title.title, cornerRadius: 10)
            .overlay(alignment: .topLeading) {
                // Hardly a badge fits beside another on a small poster: all down the left, In library first.
                VStack(alignment: .leading, spacing: 4) {
                    posterBadge
                    factBadges
                }
                .padding(4)
            }
    }

    private var card: some View {
        HStack(alignment: .top, spacing: 12) {
            Poster(url: PosterSize.small.url(title.posterUrl), title: title.title, cornerRadius: 10)
                .frame(width: 64)
                .largestTextSizeInFixedRoom()
            VStack(alignment: .leading, spacing: 4) {
                Text(title.title)
                    .font(.system(.headline, weight: .bold))
                    .tracking(-0.2)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                Text(([spotted.caption()] + facts.texts(of: spotted)).joined(separator: " · "))
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .oneLineUnlessLarge()
                if let genres = title.genres, !genres.isEmpty {
                    Text(genres.prefix(3).joined(separator: ", "))
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundStyle(Palette.secondaryText)
                        .oneLineUnlessLarge()
                }
                if spotted.isInLibrary {
                    Badge(text: "In library", fill: Palette.ok.opacity(0.18), color: Palette.ok)
                        .padding(.top, 4)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }

    /// The facts chosen that the title has, one under the other.
    private var factBadges: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(facts.texts(of: spotted), id: \.self) { text in
                Badge(text: text, fill: Palette.posterFactFill, color: Palette.inkOnDeep)
                    .lineLimit(1)
            }
        }
    }

    /// Over the poster, as the Library's poster facts are: readable on any image.
    @ViewBuilder private var posterBadge: some View {
        if spotted.isInLibrary {
            Badge(text: "In library", fill: Palette.posterFactFill, color: Palette.inkOnDeep)
                .lineLimit(1)
        }
    }
}

/// A Share without a title in one of the three layouts: a plain tile the size of a poster, a spinner
/// on it while Spotarr identifies, then "Identifying" or "Nothing spotted" and where its link comes from.
struct ShareWithoutTitleCell: View {
    let share: ShareWithoutTitle
    let layout: LibraryLayout

    var body: some View {
        Group {
            switch layout {
            case .posters: poster
            case .smallPosters: tile(cornerRadius: 10)
            case .list: card
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(share.words), \(share.source)")
    }

    private var poster: some View {
        VStack(alignment: .leading, spacing: 6) {
            tile(cornerRadius: 12)
            Text(share.words)
                .font(.system(.caption, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
            Text(share.source)
                .font(.system(.caption2))
                .foregroundStyle(Palette.tertiaryText)
                .lineLimit(1)
        }
        .largestTextSizeInFixedRoom()
    }

    private var card: some View {
        HStack(alignment: .top, spacing: 12) {
            tile(cornerRadius: 10)
                .frame(width: 64)
            VStack(alignment: .leading, spacing: 4) {
                Text(share.words)
                    .font(.system(.headline, weight: .bold))
                    .tracking(-0.2)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                Text(share.source)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .oneLineUnlessLarge()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }

    /// In place of a poster, 2:3 as one.
    private func tile(cornerRadius: CGFloat) -> some View {
        Color.clear
            .aspectRatio(2.0 / 3.0, contentMode: .fit)
            .background(Palette.poster)
            .overlay {
                if share.identification.isIdentifying {
                    ProgressView().tint(Palette.secondaryText)
                } else {
                    Image(systemName: "questionmark")
                        .font(.system(size: 20, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }
}
