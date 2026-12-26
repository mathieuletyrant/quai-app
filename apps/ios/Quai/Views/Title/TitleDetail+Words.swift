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
        case .onDisk: String(localized: "On disk")
        case .notMonitored: String(localized: "Not monitored")
        case .missing: [String(localized: "Missing"), day(locale: locale)].compactMap(\.self).joined(separator: " · ")
        case .toAir: day(locale: locale) ?? String(localized: "TBA")
        }
    }

    private func day(locale: Locale) -> String? {
        EpisodeRow(season: season, episode: episode, title: title, airsAt: airsAt).day(locale: locale)
    }
}

extension SeasonDetail {
    /// "Season 2", or "Specials" for season 0.
    var name: String { Self.name(number) }

    static func name(_ number: Int) -> String { number == 0 ? String(localized: "Specials") : String(localized: "Season \(number)") }

    /// "S02"
    var code: String { String(format: "S%02d", number) }

    /// Whether the searches have something to look for in it: aired episodes missing, in a season Sonarr monitors.
    var isSearched: Bool { monitored && !missing.isEmpty }

    /// Whether an episode of it is one of those missing, as its Quai Home says.
    func misses(_ episode: SeasonEpisode) -> Bool { missing.contains { $0.episode == episode.episode } }

    /// The id an episode's own searches go by (Search now, an interactive search): one the season misses, in a
    /// season that is searched, from a Quai Home that names episodes; nil otherwise.
    func searchableId(of episode: SeasonEpisode) -> String? { isSearched && misses(episode) ? episode.id : nil }

    /// The episodes an unfolded season lists: every one, from a Quai Home that sends them; else only
    /// those missing, as an older one did.
    var listed: [SeasonEpisode] {
        episodes ?? missing.map {
            SeasonEpisode(season: $0.season, episode: $0.episode, title: $0.title, airsAt: $0.airsAt, onDisk: false, monitored: true)
        }
    }

    /// "8 of 10 · 19 GB"; "None of 10 on disk" with nothing yet, "Not monitored" when Sonarr won't download it either.
    var summary: String {
        // Its own key: a season agrees in the feminine in French.
        if !monitored, have == 0, total > 0 { return String(localized: "Not monitored.feminine", defaultValue: "Not monitored") }
        return EpisodesOnDisk.line(have: have, total: total, sizeBytes: sizeBytes) ?? String(localized: "No episodes")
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
        on ? String(localized: "\(serviceName) downloads what it misses") : String(localized: "\(serviceName) downloads nothing for it")
    }

    static func failureTitle(turningOn: Bool) -> String {
        turningOn ? String(localized: "Couldn't monitor it") : String(localized: "Couldn't stop monitoring it")
    }

    /// Under a series' Next seasons switch: what Sonarr does with a season announced later.
    static func nextSeasonsLine(on: Bool) -> String {
        on ? String(localized: "Sonarr monitors each new season") : String(localized: "Sonarr leaves new seasons not monitored")
    }

    static let nextSeasonsFailureTitle = String(localized: "Couldn't change its next seasons")

    /// An episode's, a bookmark as in Sonarr, for VoiceOver: what a tap does.
    static func episodeLabel(on: Bool, episode: Int) -> String {
        on ? String(localized: "Stop monitoring episode \(episode)") : String(localized: "Monitor episode \(episode)")
    }

    /// A season's, the same bookmark on its heading: a tap turns its episodes with it.
    static func seasonLabel(on: Bool, season: String) -> String {
        on ? String(localized: "Stop monitoring \(season)") : String(localized: "Monitor \(season)")
    }
}

/// How much of a season, or of a whole series, is on disk.
enum EpisodesOnDisk {
    /// "8 of 10 · 19 GB", "None of 10 on disk"; nil with no episode to count.
    static func line(have: Int, total: Int, sizeBytes: Double) -> String? {
        guard have > 0 else { return total == 0 ? nil : String(localized: "None of \(total) on disk") }
        let count = String(localized: "\(have) of \(total)")
        return "\(count) · \(Format.bytes(sizeBytes))"
    }
}

extension LibraryItem {
    /// A series' episodes, out of Sonarr's count (monitored aired episodes, plus every one with a
    /// file), and what they weigh; nil for a movie, whose file says its size.
    var episodesLine: String? {
        episodes.flatMap { EpisodesOnDisk.line(have: $0.have, total: $0.total, sizeBytes: sizeBytes) }
    }
}
