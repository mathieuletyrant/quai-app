import SwiftUI

typealias TitleDetail = Components.Schemas.TitleDetail
typealias SeasonDetail = Components.Schemas.SeasonDetail
typealias EpisodeRow = Components.Schemas.EpisodeRow
typealias SeasonEpisode = Components.Schemas.SeasonEpisode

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

/// What a Monitor switch of the Title page says: the title's, a season's.
enum MonitorSwitch {
    /// Under its name: what Radarr or Sonarr does with the title, as the switch stands.
    static func line(on: Bool, serviceName: String) -> String {
        on ? "\(serviceName) downloads what it misses" : "\(serviceName) downloads nothing for it"
    }

    static func failureTitle(turningOn: Bool) -> String {
        turningOn ? "Couldn't monitor it" : "Couldn't stop monitoring it"
    }

    /// Under a series' Next seasons switch: what Sonarr does with a season announced later.
    static func nextSeasonsLine(on: Bool) -> String {
        on ? "Sonarr monitors each new season" : "Sonarr leaves new seasons not monitored"
    }

    static let nextSeasonsFailureTitle = "Couldn't change its next seasons"

    /// An episode's, a bookmark as in Sonarr, for VoiceOver: what a tap does.
    static func episodeLabel(on: Bool, episode: Int) -> String {
        on ? "Stop monitoring episode \(episode)" : "Monitor episode \(episode)"
    }

    /// A season's, the same bookmark on its heading: a tap turns its episodes with it.
    static func seasonLabel(on: Bool, season: String) -> String {
        on ? "Stop monitoring \(season)" : "Monitor \(season)"
    }
}

/// A season's or an episode's Monitor switch, Sonarr's bookmark: filled when Sonarr monitors it.
struct MonitorBookmark: View {
    let monitoring: SeasonsMonitoring
    let id: String
    /// As Sonarr says.
    let monitored: Bool
    /// For VoiceOver, what a tap does, from whether it is on.
    let label: (Bool) -> String
    let identifier: String

    var body: some View {
        let isOn = monitoring.isOn(id, monitored)
        Button { monitoring.set(id, !isOn) } label: {
            Image(systemName: isOn ? "bookmark.fill" : "bookmark")
                .foregroundStyle(isOn ? Palette.accent : Palette.tertiaryText)
                .frame(width: 32, height: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!monitoring.canTurn(id))
        .accessibilityLabel(label(isOn))
        .accessibilityIdentifier(identifier)
    }
}

/// The Monitor switches of a series' seasons and episodes: Sonarr downloads nothing of a series it doesn't
/// monitor, so they wait for the series' own.
struct SeasonsMonitoring {
    /// Whether Sonarr monitors the series.
    let series: Bool
    /// What each switch is being turned to, by its id.
    let switching: [String: Bool]
    let set: (_ id: String, _ monitored: Bool) -> Void

    /// Where the switch of this id stands: as it is being turned, else as Sonarr says.
    func isOn(_ id: String, _ monitored: Bool) -> Bool { switching[id] ?? monitored }
    func canTurn(_ id: String) -> Bool { series && switching[id] == nil }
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

/// A Monitor switch of the Title page: "Monitor", and under it what Radarr or Sonarr does as it stands. A series'
/// Next seasons switch is one too, under its own name and line.
struct MonitorToggle: View {
    var title = "Monitor"
    /// Its own line, from whether it is on; nil for Monitor's.
    var line: ((Bool) -> String)?
    /// As Radarr or Sonarr says.
    let isOn: Bool
    /// What it is being turned to while the service is asked; nil otherwise.
    let turningTo: Bool?
    let serviceName: String
    let identifier: String
    let set: (Bool) -> Void

    var body: some View {
        Toggle(isOn: Binding(get: { turningTo ?? isOn }, set: { set($0) })) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                Text(line?(turningTo ?? isOn) ?? MonitorSwitch.line(on: turningTo ?? isOn, serviceName: serviceName))
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
            }
        }
        .tint(.quaiAccent)
        .disabled(turningTo != nil)
        .accessibilityIdentifier(identifier)
    }
}
