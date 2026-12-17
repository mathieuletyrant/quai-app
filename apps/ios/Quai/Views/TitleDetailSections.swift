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
    /// "S02E03 · Who Is Alive?"
    var name: String { EpisodeRow(season: season, episode: episode, title: title, airsAt: airsAt).name }

    /// An episode with no air date hasn't aired.
    func status(now: Date = .now) -> EpisodeStatus {
        if onDisk { return .onDisk }
        guard let airsAt, airsAt <= now.timeIntervalSince1970 else { return .toAir }
        return monitored ? .missing : .notMonitored
    }

    /// What the row says on its right: "On disk", "Not monitored", or its air date ("TBA" without one).
    func label(now: Date = .now, locale: Locale = .current) -> String {
        switch status(now: now) {
        case .onDisk: "On disk"
        case .notMonitored: "Not monitored"
        case .missing, .toAir: EpisodeRow(season: season, episode: episode, title: title, airsAt: airsAt).day(locale: locale) ?? "TBA"
        }
    }
}

extension SeasonDetail {
    /// "Season 2", or "Specials" for season 0.
    var name: String { number == 0 ? "Specials" : "Season \(number)" }

    /// The episodes an unfolded season lists: every one, from a Quai Home that sends them; else only
    /// those missing, as an older one did.
    var listed: [SeasonEpisode] {
        episodes ?? missing.map {
            SeasonEpisode(season: $0.season, episode: $0.episode, title: $0.title, airsAt: $0.airsAt, onDisk: false, monitored: true)
        }
    }

    /// "8 of 10 · 19 GB"; "None on disk" with nothing yet.
    var summary: String {
        EpisodesOnDisk.line(have: have, total: total, sizeBytes: sizeBytes) ?? "No episodes"
    }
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

/// A movie's file: its quality, its video, its audio and its subtitles.
struct MediaFileSection: View {
    let file: Components.Schemas.MediaFile
    /// Nil when there is nothing to say of them.
    let torrents: [TitleTorrent]?

    var body: some View {
        DetailHeading(title: "File")
        GroupedSection(footer: "Read off the file by Radarr. Subtitles beside it (Bazarr's) aren't counted.") {
            if let quality = file.quality { ListRow(title: "Quality", value: quality) }
            if let codec = file.videoCodec { ListRow(title: "Video", value: codec) }
            ListRow(title: "Audio", value: Languages.names(file.audioLanguages) ?? "Unknown")
            ListRow(title: "Subtitles", value: Languages.names(file.subtitleLanguages) ?? "None inside")
            ListRow(title: "Size", value: Format.bytes(file.sizeBytes))
            if let torrents { TitleTorrentsFold(torrents: torrents) }
        }
    }
}

/// A series' seasons, each unfolding on a tap into what it misses and what its files are.
struct SeasonsSection: View {
    let seasons: [SeasonDetail]
    let next: EpisodeRow?
    let torrents: TitleTorrents?
    let hasDownloadClient: Bool
    /// The season whose Search now runs, and whose has run.
    let searching: String?
    let searched: Set<String>
    let search: (String) -> Void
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
                VStack(alignment: .leading, spacing: 10) {
                    if !season.monitored {
                        Text("Sonarr doesn't monitor this season.")
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.secondaryText)
                    }
                    ForEach(season.listed, id: \.episode) { episode in
                        episodeRow(episode)
                    }
                    fileLine("Quality", season.qualities.joined(separator: ", "))
                    fileLine("Audio", Languages.names(season.audioLanguages) ?? "")
                    fileLine("Subtitles", Languages.names(season.subtitleLanguages) ?? "")
                    if season.have > 0, let torrents = torrents.flatMap({
                        $0.shown($0.of(season: season.number), hasDownloadClient: hasDownloadClient)
                    }) {
                        TitleTorrentsFold(torrents: torrents, season: season.number)
                    }
                    if !season.missing.isEmpty, season.monitored {
                        searchButton(season)
                    }
                }
                .padding(14)
            }
        }
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }

    /// "S02E03 · Who Is Alive?" and where it stands: on disk, missing (its date, in Wanted's colour),
    /// not monitored, or the day it airs.
    private func episodeRow(_ episode: SeasonEpisode) -> some View {
        let status = episode.status()
        return HStack(alignment: .firstTextBaseline) {
            Text(episode.name)
                .font(QuaiFont.subheadline)
                .foregroundStyle(status == .onDisk ? Palette.primaryText : Palette.secondaryText)
                .lineLimit(2)
            Spacer(minLength: 8)
            Text(episode.label())
                .font(QuaiFont.caption)
                .foregroundStyle(statusColor(status))
        }
    }

    private func statusColor(_ status: EpisodeStatus) -> Color {
        switch status {
        case .onDisk: Palette.ok
        case .missing: Palette.wantedText
        case .notMonitored, .toAir: Palette.tertiaryText
        }
    }

    /// "Audio  French, English", only when the season's files say it.
    @ViewBuilder private func fileLine(_ title: String, _ value: String) -> some View {
        if !value.isEmpty {
            HStack(alignment: .firstTextBaseline) {
                Text(title).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                Text(value).font(QuaiFont.caption).foregroundStyle(Palette.primaryText).multilineTextAlignment(.trailing)
            }
        }
    }

    @ViewBuilder private func searchButton(_ season: SeasonDetail) -> some View {
        if searched.contains(season.id) {
            Label("Sonarr is searching", systemImage: "checkmark.circle.fill")
                .font(QuaiFont.eyebrow)
                .foregroundStyle(Palette.ok)
        } else if searching == season.id {
            ProgressView().frame(maxWidth: .infinity)
        } else {
            Button("Search for \(season.missing.count == 1 ? "it" : "them") now") { search(season.id) }
                .buttonStyle(PillButtonStyle(prominent: false))
                .accessibilityIdentifier("search-season-\(season.number)")
        }
    }
}
