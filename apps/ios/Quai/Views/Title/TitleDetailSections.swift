import SwiftUI

typealias TitleDetail = Components.Schemas.TitleDetail
typealias SeasonDetail = Components.Schemas.SeasonDetail
typealias EpisodeRow = Components.Schemas.EpisodeRow
typealias SeasonEpisode = Components.Schemas.SeasonEpisode

/// A section of a title's page: its name in bold.
struct DetailHeading: View {
    let title: String

    var body: some View {
        Text(title)
            .font(.system(.title3, weight: .bold))
            .foregroundStyle(Palette.primaryText)
            .accessibilityAddTraits(.isHeader)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 4)
            .padding(.top, 8)
    }
}

extension EpisodeRow {
    /// "S02E03"
    var code: String { String(format: "S%02dE%02d", season, episode) }

    /// "S02E03 · Who Is Alive?"
    var name: String { [code, title].compactMap(\.self).joined(separator: " · ") }

    /// "31 Jan 2027", when it has an air date.
    func day(locale: Locale = .current) -> String? {
        airsAt.map {
            Date(timeIntervalSince1970: $0).formatted(Date.FormatStyle(date: .abbreviated, time: .omitted).locale(locale))
        }
    }
}

/// Where an episode of a season stands, as its row says it.
enum EpisodeStatus: Equatable {
    case onDisk
    /// Aired, monitored, without its file: Sonarr's Wanted.
    case missing
    /// Aired without its file, and Sonarr won't download it.
    case notMonitored
    /// To air: Sonarr downloads it then when monitored.
    case toAir
}

extension SeasonEpisode {
    /// "S02E03"
    var code: String { EpisodeRow(season: season, episode: episode).code }

    /// "S02E03 · Who Is Alive?"
    var name: String { EpisodeRow(season: season, episode: episode, title: title, airsAt: airsAt).name }

    /// An episode with no air date hasn't aired.
    func status(now: Date = .now) -> EpisodeStatus {
        if onDisk { return .onDisk }
        guard let airsAt, airsAt <= now.timeIntervalSince1970 else { return .toAir }
        return monitored ? .missing : .notMonitored
    }

    /// What the row says under its name: "On disk", "Not monitored", "Missing · 2 Mar 2025", or the day
    /// it airs ("TBA" without one).
    func label(now: Date = .now, locale: Locale = .current) -> String {
        switch status(now: now) {
        case .onDisk: "On disk"
        case .notMonitored: "Not monitored"
        case .missing: ["Missing", day(locale: locale)].compactMap(\.self).joined(separator: " · ")
        case .toAir: day(locale: locale) ?? "TBA"
        }
    }

    private func day(locale: Locale) -> String? {
        EpisodeRow(season: season, episode: episode, title: title, airsAt: airsAt).day(locale: locale)
    }
}

extension SeasonDetail {
    /// "Season 2", or "Specials" for season 0.
    var name: String { Self.name(number) }

    static func name(_ number: Int) -> String { number == 0 ? "Specials" : "Season \(number)" }

    /// "S02"
    var code: String { String(format: "S%02d", number) }

    /// Whether the searches have something to look for in it: aired episodes missing, in a season Sonarr monitors.
    var isSearched: Bool { monitored && !missing.isEmpty }

    /// Whether an episode of it is one of those missing, as its Quai Home says.
    func misses(_ episode: SeasonEpisode) -> Bool { missing.contains { $0.episode == episode.episode } }

    /// The episodes an unfolded season lists: every one, from a Quai Home that sends them; else only
    /// those missing, as an older one did.
    var listed: [SeasonEpisode] {
        episodes ?? missing.map {
            SeasonEpisode(season: $0.season, episode: $0.episode, title: $0.title, airsAt: $0.airsAt, onDisk: false, monitored: true)
        }
    }

    /// "8 of 10 · 19 GB"; "None of 10 on disk" with nothing yet, "Not monitored" when Sonarr won't download it either.
    var summary: String {
        if !monitored, have == 0, total > 0 { return "Not monitored" }
        return EpisodesOnDisk.line(have: have, total: total, sizeBytes: sizeBytes) ?? "No episodes"
    }
}

extension Components.Schemas.TitleDetail {
    /// Whether anything of it is on disk, for a torrent to seed.
    var hasFiles: Bool { file != nil || seasons?.contains { $0.have > 0 } == true }
}

/// How much of a season, or of a whole series, is on disk.
enum EpisodesOnDisk {
    /// "8 of 10 · 19 GB", "None of 10 on disk"; nil with no episode to count.
    static func line(have: Int, total: Int, sizeBytes: Double) -> String? {
        guard have > 0 else { return total == 0 ? nil : "None of \(total) on disk" }
        return "\(have) of \(total) · \(Format.bytes(sizeBytes))"
    }
}

extension LibraryItem {
    /// A series' episodes, out of Sonarr's count (monitored aired episodes, plus every one with a
    /// file), and what they weigh; nil for a movie, whose file says its size.
    var episodesLine: String? {
        episodes.flatMap { EpisodesOnDisk.line(have: $0.have, total: $0.total, sizeBytes: sizeBytes) }
    }
}

/// A movie's file: its quality, its video and its size, then its audio and its subtitles.
struct MediaFileSection: View {
    let file: Components.Schemas.MediaFile
    /// Its subtitles with Bazarr's; nil when they weren't read (no Bazarr, or it didn't answer).
    let subtitles: SubtitlesOnDisk?
    let subtitlesSearch: SubtitlesSearch
    let searchSubtitles: (String) -> Void

    var body: some View {
        DetailHeading(title: "File")
        GroupedSection {
            if let quality = file.quality { ListRow(title: "Quality", value: quality) }
            if let codec = file.videoCodec { ListRow(title: "Video", value: codec) }
            ListRow(title: "Size", value: Format.bytes(file.sizeBytes))
        }
        DetailHeading(title: "Audio & subtitles")
        Card {
            AudioAndSubtitles(
                audio: file.audioLanguages, inside: file.subtitleLanguages, onDisk: subtitles,
                state: subtitlesSearch, search: searchSubtitles
            )
        }
    }
}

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
    /// Monitor, for a season Sonarr doesn't monitor, by its id: it runs and has run as a Search now does.
    let monitor: (String) -> Void
    /// Opens Delete's confirmation for a season.
    let delete: (SeasonDetail) -> Void
    /// Its subtitles with Bazarr's; nil when they weren't read (no Bazarr, or it didn't answer).
    let subtitles: TitleSubtitles?
    let subtitlesSearch: SubtitlesSearch
    let searchSubtitles: (String) -> Void
    @State private var open: Set<String> = []

    var body: some View {
        if let next {
            DetailHeading(title: "Next episode")
            GroupedSection {
                ListRow(title: next.name, value: next.day() ?? "")
            }
        }
        DetailHeading(title: "Seasons")
        VStack(spacing: Metrics.tileSpacing) {
            ForEach(seasons, id: \.id) { season in
                seasonCard(season)
            }
        }
    }

    private func seasonCard(_ season: SeasonDetail) -> some View {
        let isOpen = open.contains(season.id)
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.smooth(duration: 0.25)) {
                    if isOpen { open.remove(season.id) } else { open.insert(season.id) }
                }
            } label: {
                ListRow(title: season.name, chevron: false) {
                    HStack(spacing: 8) {
                        if !season.missing.isEmpty {
                            Badge(text: "\(season.missing.count) missing", fill: Palette.wantedFill, color: Palette.wantedText)
                        }
                        Text(season.summary)
                        Image(systemName: "chevron.down")
                            .font(.system(.footnote, weight: .semibold))
                            .foregroundStyle(Palette.tertiaryText)
                            .rotationEffect(.degrees(isOpen ? 180 : 0))
                    }
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("season-\(season.number)")
            if isOpen {
                Rectangle().fill(Palette.separator).frame(height: 1)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(season.listed, id: \.episode) { episode in
                        if episode.episode != season.listed.first?.episode { rowSeparator }
                        SeasonEpisodeRow(
                            episode: episode, subtitles: subtitles?.of(season.id),
                            grabbed: episode.id.map(grabbed.has) == true, interactiveSearch: interactiveSearch(for: episode, of: season)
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
                fileLine("Quality", season.qualities.joined(separator: ", "))
                fileLine("Audio", Languages.names(season.audioLanguages) ?? "")
                fileLine("Subtitles", Languages.names(season.subtitleLanguages) ?? "")
            }
            .padding(14)
        }
    }

    /// What is done to the season whole: the searches for all it misses, its episodes and its subtitles,
    /// each saying who picks (side by side with one icon, nothing told them apart, nor from an
    /// episode's); Monitor for one Sonarr doesn't monitor; Delete for one that is over.
    @ViewBuilder private func wholeSeason(_ season: SeasonDetail) -> some View {
        let missesEpisodes = season.isSearched
        let missesSubtitles = subtitles?.of(season.id)?.missing.isEmpty == false
        if missesEpisodes || missesSubtitles || season.monitorable == true || season.deletable == true {
            rowSeparator
            VStack(alignment: .leading, spacing: 14) {
                Text("Whole season")
                    .font(QuaiFont.eyebrow)
                    .foregroundStyle(Palette.secondaryText)
                    .accessibilityAddTraits(.isHeader)
                if missesEpisodes { episodeSearches(season) }
                if missesSubtitles {
                    SearchSubtitles(
                        id: season.id, caption: "Bazarr looks for the missing ones", state: subtitlesSearch, search: searchSubtitles
                    )
                }
                if season.monitorable == true {
                    SearchAction(
                        title: "Monitor", caption: "Sonarr searches for it", systemImage: "bookmark",
                        asked: "Sonarr is searching", state: state(of: season),
                        identifier: "monitor-season-\(season.number)"
                    ) { monitor(season.id) }
                }
                if season.deletable == true {
                    Button { delete(season) } label: {
                        SearchLabel(text: "Delete season", caption: Format.bytes(season.sizeBytes), systemImage: "trash", color: Palette.alert)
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
            SearchLabel(text: "Grabbed", caption: "Sonarr is downloading it", systemImage: "checkmark", color: Palette.ok)
        } else {
            SearchAction(
                title: "Search now", caption: "Sonarr picks what to grab", systemImage: "magnifyingglass",
                asked: "Sonarr is searching", state: state(of: season),
                identifier: "search-season-\(season.number)"
            ) { search(season.id) }
            if let interactiveSearch {
                SearchAction(
                    title: "Interactive search", caption: "You pick what to grab", systemImage: "list.bullet",
                    identifier: "interactive-search-season-\(season.number)"
                ) {
                    interactiveSearch(season.id, season.code)
                }
            }
        }
    }

    /// An episode's own interactive search: one its season lists as missing, when its Quai Home names episodes.
    private func interactiveSearch(for episode: SeasonEpisode, of season: SeasonDetail) -> (() -> Void)? {
        guard let interactiveSearch, let id = episode.id, season.isSearched, season.misses(episode) else { return nil }
        return { interactiveSearch(id, episode.code) }
    }

    private func state(of season: SeasonDetail) -> SearchAction.State {
        searched.contains(season.id) ? .asked : searching == season.id ? .running : .idle
    }
}

/// One episode of an unfolded season: its number, its name, then its file (quality, size, the languages
/// it is heard and read in, the subtitles it misses), or why it has none, with an interactive search for one missing.
private struct SeasonEpisodeRow: View {
    let episode: SeasonEpisode
    /// Its season's, with Bazarr's; nil when they weren't read.
    let subtitles: SubtitlesOnDisk?
    /// Grabbed since the page was opened.
    let grabbed: Bool
    /// Opens its interactive search; nil when there is none to run.
    let interactiveSearch: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            facts
            if let interactiveSearch, !grabbed {
                SearchAction(
                    title: "Interactive search", systemImage: "list.bullet",
                    identifier: "interactive-search-\(episode.code)", search: interactiveSearch
                )
                .accessibilityLabel("Interactive search, episode \(episode.episode)")
                // Under the episode's name, past its number.
                .padding(.leading, 36)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
    }

    private var facts: some View {
        let status = episode.status()
        return HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(episode.episode)")
                .font(.system(.body, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(Palette.tertiaryText)
                .frame(minWidth: 24, alignment: .leading)
                .accessibilityLabel("Episode \(episode.episode)")
            VStack(alignment: .leading, spacing: 5) {
                Text(episode.title ?? "Episode \(episode.episode)")
                    .font(.system(.body, weight: .medium))
                    .foregroundStyle(status == .onDisk ? Palette.primaryText : Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if let file = episode.file {
                    Text([file.quality, Format.bytes(file.sizeBytes)].compactMap(\.self).joined(separator: " · "))
                        .foregroundStyle(Palette.secondaryText)
                    languages(file)
                } else if grabbed, status == .missing {
                    Text("Grabbed").foregroundStyle(Palette.ok)
                } else {
                    Text(episode.label()).foregroundStyle(color(status))
                }
            }
            .font(QuaiFont.caption)
            .frame(maxWidth: .infinity, alignment: .leading)
            if status == .onDisk {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(Palette.ok)
                    .accessibilityLabel("On disk")
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func languages(_ file: Components.Schemas.MediaFile) -> some View {
        let missing = subtitles?.missing(in: episode.episode) ?? []
        if let audio = Languages.names(file.audioLanguages) {
            line("speaker.wave.2", label: "Audio") { Text(audio).foregroundStyle(Palette.secondaryText) }
        }
        line("captions.bubble", label: "Subtitles") {
            if let read = Languages.names(subtitles?.languages(of: episode.episode) ?? file.subtitleLanguages) {
                Text(read).foregroundStyle(Palette.secondaryText)
            } else if missing.isEmpty {
                Text("None").foregroundStyle(Palette.tertiaryText)
            }
            ForEach(missing, id: \.self) { one in
                Text("\(one.name()) missing").foregroundStyle(Palette.wantedText)
            }
        }
    }

    private func line(_ systemImage: String, label: String, @ViewBuilder words: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: systemImage)
                .font(.system(.caption2))
                .foregroundStyle(Palette.tertiaryText)
                .frame(width: 18, alignment: .leading)
                .accessibilityLabel(label)
            FlowLayout(spacing: 8) { words() }
        }
    }

    private func color(_ status: EpisodeStatus) -> Color {
        switch status {
        case .onDisk: Palette.ok
        case .missing: Palette.wantedText
        case .notMonitored, .toAir: Palette.tertiaryText
        }
    }
}
