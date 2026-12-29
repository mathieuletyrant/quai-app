import SwiftUI

/// A series' seasons, each unfolding on a tap into what it misses and what its files are.
struct SeasonsSection: View {
    let seasons: [SeasonDetail]
    let next: EpisodeRow?
    /// The season whose Search now runs, and whose has run.
    let searching: String?
    let searched: Set<String>
    let search: (String) -> Void
    /// What was grabbed since the page was opened.
    let grabbed: Grabbed
    /// Opens an interactive search for a season or an episode, by its id and its code; nil from a Quai Home without them.
    let interactiveSearch: ((_ id: String, _ code: String) -> Void)?
    /// Opens the one that replaces an episode's file; nil from a Quai Home that can't.
    let replace: ((_ id: String, _ code: String) -> Void)?
    /// The Monitor button of a Quai Home older than the switches, for a season Sonarr doesn't monitor, by its id:
    /// it runs and has run as a Search now does.
    let monitor: (String) -> Void
    /// The seasons' and episodes' Monitor switches; nil from a Quai Home older than them.
    let monitoring: SeasonsMonitoring?
    /// Opens Delete's confirmation for a season.
    let delete: (SeasonDetail) -> Void
    /// Its subtitles with Bazarr's; nil when they weren't read (no Bazarr, or it didn't answer).
    let subtitles: TitleSubtitles?
    let subtitlesSearch: SubtitlesSearch
    let searchSubtitles: (String) -> Void
    @State private var open: Set<String> = []

    var body: some View {
        if let next {
            DetailHeading(title: String(localized: "Next episode"))
            GroupedSection {
                ListRow(title: next.name, value: next.day() ?? "")
            }
        }
        DetailHeading(title: String(localized: "Seasons"))
        VStack(spacing: Metrics.tileSpacing) {
            ForEach(seasons, id: \.id) { season in
                seasonCard(season)
            }
        }
    }

    private func seasonCard(_ season: SeasonDetail) -> some View {
        let isOpen = open.contains(season.id)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                // As in Sonarr: the season's bookmark before its name, turning its episodes with it.
                if let monitoring {
                    MonitorBookmark(
                        monitoring: monitoring, id: season.id, monitored: season.monitored,
                        label: { MonitorSwitch.seasonLabel(on: $0, season: season.name) }, identifier: "monitor-season-\(season.number)"
                    )
                    // Into the row's own margin: the heading keeps room for what the season has, on one line.
                    .padding(.leading, 6)
                    .padding(.trailing, -10)
                }
                Button {
                    withAnimation(.smooth(duration: 0.25)) {
                        if isOpen { open.remove(season.id) } else { open.insert(season.id) }
                    }
                } label: {
                    ListRow(title: season.name, chevron: false) {
                        HStack(spacing: 8) {
                            if !season.missing.isEmpty {
                                Badge(text: String(localized: "\(season.missing.count) missing"), fill: Palette.wantedFill, color: Palette.wantedText)
                            }
                            Text(season.summary).lineLimit(1).minimumScaleFactor(0.8)
                            Image(systemName: "chevron.down")
                                .font(.system(.footnote, weight: .semibold))
                                .foregroundStyle(Palette.tertiaryText)
                                .rotationEffect(.degrees(isOpen ? 180 : 0))
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("season-\(season.number)")
            }
            if isOpen {
                Rectangle().fill(Palette.separator).frame(height: 1)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(season.listed, id: \.episode) { episode in
                        if episode.episode != season.listed.first?.episode { rowSeparator }
                        SeasonEpisodeRow(
                            episode: episode, subtitles: subtitles?.of(season.id),
                            grabbed: episode.id.map(grabbed.has) == true, interactiveSearch: interactiveSearch(for: episode, of: season),
                            search: searchNow(for: episode, of: season),
                            searchState: episode.id.map(state(of:)) ?? .idle, monitoring: monitoring
                        )
                    }
                    filesSummary(season)
                    wholeSeason(season)
                }
            }
        }
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }

    /// "Quality  WEBDL-1080p", only when the season's files say it.
    @ViewBuilder private func fileLine(_ title: String, _ value: String) -> some View {
        if !value.isEmpty {
            HStack(alignment: .firstTextBaseline) {
                Text(title).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                Text(value).font(QuaiFont.caption).foregroundStyle(Palette.primaryText).multilineTextAlignment(.trailing)
            }
        }
    }

    private var rowSeparator: some View {
        Rectangle().fill(Palette.separator).frame(height: 1).padding(.leading, 14)
    }

    /// Its files' quality and languages, from a Quai Home that doesn't send each episode's.
    @ViewBuilder private func filesSummary(_ season: SeasonDetail) -> some View {
        if season.have > 0, !season.listed.contains(where: { $0.file != nil }) {
            rowSeparator
            VStack(alignment: .leading, spacing: 10) {
                fileLine(String(localized: "Quality"), season.qualities.joined(separator: ", "))
                fileLine(String(localized: "Audio"), Languages.names(season.audioLanguages) ?? "")
                fileLine(String(localized: "Subtitles"), Languages.names(season.subtitleLanguages) ?? "")
            }
            .padding(14)
        }
    }

    /// What is done to the season whole: the searches for all it misses, its episodes and its subtitles,
    /// each saying who picks (side by side with one icon, nothing told them apart, nor from an
    /// episode's); the Monitor button of an older Quai Home; Delete for one that is over.
    @ViewBuilder private func wholeSeason(_ season: SeasonDetail) -> some View {
        let missesEpisodes = season.isSearched
        let missesSubtitles = subtitles?.of(season.id)?.missing.isEmpty == false
        let monitorButton = monitoring == nil && season.monitorable == true
        if missesEpisodes || missesSubtitles || monitorButton || season.deletable == true {
            rowSeparator
            VStack(alignment: .leading, spacing: 14) {
                Text("Whole season")
                    .font(QuaiFont.eyebrow)
                    .foregroundStyle(Palette.secondaryText)
                    .accessibilityAddTraits(.isHeader)
                if missesEpisodes { episodeSearches(season) }
                if missesSubtitles {
                    SearchSubtitles(
                        id: season.id, caption: String(localized: "Bazarr looks for the missing ones"), state: subtitlesSearch, search: searchSubtitles
                    )
                }
                if monitorButton {
                    SearchAction(
                        title: String(localized: "Monitor"), caption: String(localized: "Sonarr searches for it"), systemImage: "bookmark",
                        asked: String(localized: "Sonarr is searching"), state: state(of: season),
                        identifier: "monitor-season-\(season.number)"
                    ) { monitor(season.id) }
                }
                if season.deletable == true {
                    Button { delete(season) } label: {
                        SearchLabel(text: String(localized: "Delete season"), caption: Format.bytes(season.sizeBytes), systemImage: "trash", color: Palette.alert)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("delete-season-\(season.number)")
                }
            }
            .padding(14)
        }
    }

    /// Search now and the interactive search for the season's missing episodes, until they were grabbed.
    @ViewBuilder private func episodeSearches(_ season: SeasonDetail) -> some View {
        if grabbed.has(allOf: season) {
            SearchLabel(text: String(localized: "Grabbed"), caption: String(localized: "Sonarr is downloading it"), systemImage: "checkmark", color: Palette.ok)
        } else {
            SearchAction(
                title: String(localized: "Search now"), caption: String(localized: "Sonarr picks what to grab"), systemImage: "magnifyingglass",
                asked: String(localized: "Sonarr is searching"), state: state(of: season),
                identifier: "search-season-\(season.number)"
            ) { search(season.id) }
            if let interactiveSearch {
                SearchAction(
                    title: String(localized: "Interactive search"), caption: String(localized: "You pick what to grab"), systemImage: "list.bullet",
                    identifier: "interactive-search-season-\(season.number)"
                ) {
                    interactiveSearch(season.id, season.code)
                }
            }
        }
    }

    /// An episode's own interactive search: to replace its file, or for one its season lists as missing, when its
    /// Quai Home names episodes.
    private func interactiveSearch(for episode: SeasonEpisode, of season: SeasonDetail) -> (() -> Void)? {
        if episode.onDisk {
            guard let replace, let id = episode.id else { return nil }
            return { replace(id, episode.code) }
        }
        guard let interactiveSearch, let id = season.searchableId(of: episode) else { return nil }
        return { interactiveSearch(id, episode.code) }
    }

    /// An episode's own Search now, for the same ones: Sonarr picks what to grab for it alone.
    private func searchNow(for episode: SeasonEpisode, of season: SeasonDetail) -> (() -> Void)? {
        guard let id = season.searchableId(of: episode) else { return nil }
        return { search(id) }
    }

    private func state(of season: SeasonDetail) -> SearchAction.State { state(of: season.id) }

    /// Where the Search now of this id stands: a season's, or an episode's.
    private func state(of id: String) -> SearchAction.State {
        searched.contains(id) ? .asked : searching == id ? .running : .idle
    }
}
