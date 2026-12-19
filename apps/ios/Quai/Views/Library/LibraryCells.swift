import SwiftUI

/// A title as a card: its poster with where it stands and its quality, then its year, length,
/// story and genres.
struct LibraryCard: View {
    let item: LibraryItem

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 8) {
                Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 14)
                StatusPill(item: item)
                if let quality = item.quality {
                    Text(quality)
                        .font(.system(.caption, weight: .bold))
                        .foregroundStyle(Palette.primaryText)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: 26)
                        .background(Palette.raised, in: Capsule())
                }
            }
            .frame(width: 108)
            .largestTextSizeInFixedRoom()
            VStack(alignment: .leading, spacing: 5) {
                Text(item.title)
                    .font(.system(.title3, weight: .bold))
                    .tracking(-0.3)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                if let year = item.year {
                    Text(String(year))
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.secondaryText)
                }
                if let runtime = item.runtimeLabel {
                    Label(runtime, systemImage: "film")
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.primaryText)
                }
                if let overview = item.overview {
                    Text(overview)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .lineLimit(5)
                        .padding(.top, 2)
                }
                if let genres = item.genres, !genres.isEmpty {
                    Text(genres.prefix(3).joined(separator: ", "))
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundStyle(Palette.secondaryText)
                        .oneLineUnlessLarge()
                        .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(14)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// Where a title stands, under its poster on a card: "Complete", "8 of 10", "Wanted"…
struct StatusPill: View {
    let item: LibraryItem

    var body: some View {
        let pill = item.statusPill
        Label {
            Text(pill.text)
        } icon: {
            if let symbol = pill.systemImage { Image(systemName: symbol) }
        }
        .font(.system(.caption, weight: .bold))
        .foregroundStyle(pill.color)
        .lineLimit(1)
        .frame(maxWidth: .infinity, minHeight: 26)
        .background(pill.color.opacity(0.18), in: Capsule())
    }
}

/// What a card's pill says, its symbol and its color.
struct Pill {
    let text: String
    var systemImage: String?
    let color: Color
}

extension LibraryItem {
    /// What the card's pill says: a movie on disk, a series whole or how much of it, or why not.
    var statusPill: Pill {
        switch status {
        case .available:
            if let episodes, episodes.total > 0, episodes.have < episodes.total {
                return Pill(text: "\(episodes.have) of \(episodes.total)", color: Palette.ok)
            }
            return Pill(text: "Complete", systemImage: "checkmark", color: Palette.ok)
        case .downloading:
            return Pill(text: progress.map(Format.percent) ?? "Downloading", systemImage: "arrow.down", color: Palette.downloads)
        case .wanted:
            return Pill(text: "Wanted", color: Palette.wantedText)
        case .notAvailable:
            return Pill(text: "Not out yet", color: Palette.secondaryText)
        case .notMonitored:
            return Pill(text: "Not monitored", color: Palette.tertiaryText)
        }
    }
}

/// One poster of the grid, 2:3, with its title and caption under it.
struct PosterCell: View {
    let item: LibraryItem
    var facts = PosterFacts()

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 12)
                .overlay(alignment: .top) { PosterMarks(item: item, facts: facts.of(item)).padding(6) }
            Text(item.title)
                .font(.system(.caption, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
            Text(item.gridCaption())
                .font(.system(.caption2))
                .foregroundStyle(Palette.tertiaryText)
                .lineLimit(1)
        }
        .largestTextSizeInFixedRoom()
        .accessibilityElement(children: .combine)
    }
}

/// One poster of the small posters, 2:3, with nothing under it: VoiceOver says what isn't written.
struct SmallPosterCell: View {
    let item: LibraryItem
    var facts = PosterFacts()

    var body: some View {
        Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 10)
            .overlay(alignment: .top) { PosterMarks(item: item, facts: facts.of(item), oneColumn: true).padding(4) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(item.spokenPoster(facts: facts))
    }
}

/// Over a poster's top: its facts down the left, its status on the right, where the first fact
/// leaves it the room; else the facts start under the status.
struct PosterMarks: View {
    let item: LibraryItem
    let facts: [PosterFact]
    /// On a small poster, where hardly a fact fits beside the status: all down the left, the status first.
    var oneColumn = false

    var body: some View {
        if oneColumn {
            VStack(alignment: .leading, spacing: 4) {
                StatusBadge(item: item).lineLimit(1)
                ForEach(facts, content: badge)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            ViewThatFits(in: .horizontal) {
                marks(beside: facts.prefix(1), under: facts.dropFirst())
                marks(beside: [], under: facts[...])
            }
        }
    }

    private func marks(beside: ArraySlice<PosterFact>, under: ArraySlice<PosterFact>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 0) {
                ForEach(beside, content: badge)
                Spacer(minLength: 4)
                StatusBadge(item: item)
            }
            ForEach(under, content: badge)
        }
    }

    private func badge(_ fact: PosterFact) -> some View {
        Badge(text: fact.text(of: item) ?? "", fill: Palette.posterFactFill, color: Palette.inkOnDeep)
            .lineLimit(1)
            .accessibilityLabel(fact.spoken(of: item) ?? "")
    }
}

/// "wanted" or the download's percent, on the poster's corner. Nothing once on disk, nor when
/// Radarr or Sonarr isn't looking for it (not monitored, or not out yet).
struct StatusBadge: View {
    let item: LibraryItem

    var body: some View {
        switch item.status {
        case .available, .notAvailable, .notMonitored:
            EmptyView()
        case .wanted:
            Badge(text: "wanted", fill: Palette.wantedFill, color: Palette.wantedText)
        case .downloading:
            Badge(text: item.progress.map(Format.percent) ?? "downloading", fill: Palette.downloadingFill, color: Palette.downloads)
        }
    }
}
