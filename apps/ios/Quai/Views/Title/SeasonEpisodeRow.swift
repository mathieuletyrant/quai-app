import SwiftUI

/// One episode of an unfolded season: its number, its name, then its file (quality, size, its name, the languages
/// it is heard and read in, the subtitles it misses), or why it has none, with Search now and an interactive
/// search for one missing, or the latter alone to replace its file.
struct SeasonEpisodeRow: View {
    let episode: SeasonEpisode
    /// Its season's, with Bazarr's; nil when they weren't read.
    let subtitles: SubtitlesOnDisk?
    /// Grabbed since the page was opened.
    let grabbed: Bool
    /// Opens its interactive search; nil when there is none to run.
    let interactiveSearch: (() -> Void)?
    /// Its own Search now, and where it stands; nil when it misses nothing Sonarr looks for.
    var search: (() -> Void)?
    var searchState = SearchAction.State.idle
    /// Its Monitor switch; nil from a Quai Home older than it.
    var monitoring: SeasonsMonitoring?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                facts
                replaceButton
                monitorBookmark
            }
            if let search, !grabbed {
                SearchAction(
                    title: String(localized: "Search now"), systemImage: "magnifyingglass", asked: String(localized: "Sonarr is searching"), state: searchState,
                    identifier: "search-\(episode.code)", search: search
                )
                .accessibilityLabel("Search now, episode \(episode.episode)")
                .padding(.leading, 36)
            }
            if let interactiveSearch, !grabbed, !episode.onDisk {
                SearchAction(
                    title: String(localized: "Interactive search"), systemImage: "list.bullet",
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
                Text(episode.title ?? String(localized: "Episode \(episode.episode)"))
                    .font(.system(.body, weight: .medium))
                    .foregroundStyle(status == .onDisk ? Palette.primaryText : Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if let file = episode.file {
                    Text([file.quality, Format.bytes(file.sizeBytes)].compactMap(\.self).joined(separator: " · "))
                        .foregroundStyle(Palette.secondaryText)
                    if let name = file.name {
                        Text(name.breakingAfterDots)
                            .foregroundStyle(Palette.tertiaryText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityLabel(name)
                    }
                    languages(file)
                    if grabbed { Text("Grabbed").foregroundStyle(Palette.ok) }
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

    /// The interactive search that replaces its file: its symbol alone, a whole season on disk has one on each row.
    @ViewBuilder private var replaceButton: some View {
        if let interactiveSearch, !grabbed, episode.onDisk {
            Button(action: interactiveSearch) {
                Image(systemName: "list.bullet")
                    .foregroundStyle(Palette.accent)
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Interactive search, episode \(episode.episode)")
            .accessibilityIdentifier("interactive-search-\(episode.code)")
        }
    }

    /// Its Monitor switch, Sonarr's bookmark: filled when Sonarr monitors the episode.
    @ViewBuilder private var monitorBookmark: some View {
        if let monitoring, let id = episode.id {
            MonitorBookmark(
                monitoring: monitoring, id: id, monitored: episode.monitored,
                label: { MonitorSwitch.episodeLabel(on: $0, episode: episode.episode) }, identifier: "monitor-\(episode.code)"
            )
        }
    }

    @ViewBuilder private func languages(_ file: Components.Schemas.MediaFile) -> some View {
        let missing = subtitles?.missing(in: episode.episode) ?? []
        if let audio = Languages.names(file.audioLanguages) {
            line("speaker.wave.2", label: String(localized: "Audio")) { Text(audio).foregroundStyle(Palette.secondaryText) }
        }
        line("captions.bubble", label: String(localized: "Subtitles")) {
            let read = subtitles?.names(of: episode.episode) ?? Subtitles.names(file.subtitleLanguages, hearingImpaired: nil)
            if !read.isEmpty {
                Text(read.joined(separator: ", ")).foregroundStyle(Palette.secondaryText)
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
