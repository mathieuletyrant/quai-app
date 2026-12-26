import SwiftUI

/// A title as a card, a few lines high: its poster, then its title, its year and length, its genres,
/// and where it stands with its quality. What it is about is its page's.
struct LibraryCard: View {
    let item: LibraryItem
    /// In place of its year and length.
    var caption: String?

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 10)
                .frame(width: 64)
                .largestTextSizeInFixedRoom()
            VStack(alignment: .leading, spacing: 4) {
                Text(item.title)
                    .font(.system(.headline, weight: .bold))
                    .tracking(-0.2)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(2)
                if let facts = caption ?? item.cardFacts {
                    Text(facts)
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.secondaryText)
                        .oneLineUnlessLarge()
                }
                if let genres = item.genres, !genres.isEmpty {
                    Text(genres.prefix(3).joined(separator: ", "))
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundStyle(Palette.secondaryText)
                        .oneLineUnlessLarge()
                }
                // Side by side where they fit; at the largest text sizes, one under the other.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 6) { pills }
                    VStack(alignment: .leading, spacing: 6) { pills }
                }
                .padding(.top, 4)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var pills: some View {
        StatusPill(item: item)
        if let quality = item.quality {
            Text(quality)
                .font(.system(.caption, weight: .bold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(minHeight: 24)
                .background(Palette.raised, in: Capsule())
        }
    }
}

extension LibraryItem {
    /// "2024 · 2h 47m": a card's year and length; nil when Radarr or Sonarr know neither.
    var cardFacts: String? {
        let facts = [year.map { String($0) }, runtimeLabel].compactMap(\.self)
        return facts.isEmpty ? nil : facts.joined(separator: " · ")
    }
}

/// Where a title stands, on its card: "Complete", "8 of 10", "Wanted"…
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
        .padding(.horizontal, 10)
        .frame(minHeight: 24)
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
                return Pill(text: String(localized: "\(episodes.have) of \(episodes.total)"), color: Palette.ok)
            }
            return Pill(text: String(localized: "Complete"), systemImage: "checkmark", color: Palette.ok)
        case .downloading:
            return Pill(text: progress.map(Format.percent) ?? String(localized: "Downloading"), systemImage: "arrow.down", color: Palette.downloads)
        case .wanted:
            return Pill(text: String(localized: "Wanted"), color: Palette.wantedText)
        case .notAvailable:
            return Pill(text: String(localized: "Not out yet"), color: Palette.secondaryText)
        case .notMonitored:
            return Pill(text: String(localized: "Not monitored"), color: Palette.tertiaryText)
        }
    }
}

/// One poster of the grid, 2:3, with its title and caption under it.
struct PosterCell: View {
    let item: LibraryItem
    var facts = PosterFacts()
    /// In place of the grid's own.
    var caption: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 12)
                .overlay(alignment: .top) { PosterMarks(item: item, facts: facts.of(item)).padding(6) }
            Text(item.title)
                .font(.system(.caption, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
            Text(caption ?? item.gridCaption())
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
    /// In place of the grid's own.
    var caption: String?

    var body: some View {
        Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 10)
            .overlay(alignment: .top) { PosterMarks(item: item, facts: facts.of(item), oneColumn: true).padding(4) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(item.spokenPoster(facts: facts, caption: caption))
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
            Badge(text: String(localized: "wanted"), fill: Palette.wantedFill, color: Palette.wantedText)
        case .downloading:
            Badge(text: item.progress.map(Format.percent) ?? String(localized: "downloading"), fill: Palette.downloadingFill, color: Palette.downloads)
        }
    }
}
