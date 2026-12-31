import SwiftUI

typealias TitleDeletion = Components.Schemas.TitleDeletion
typealias TitleDeleted = Components.Schemas.TitleDeleted

/// What Delete's confirmation says of a deletion, apart from its views: a movie's, a whole series' or one season's.
extension TitleDeletion {
    static let keepInSeerrStorageKey = "keepInSeerr"

    /// What will become of it, place by place: nothing is done yet. `keeping`: for its next seasons.
    func fates(keeping: Bool, staysInSeerr: Bool = false) -> [Fate] {
        if let season { return seasonFates(season) }
        return kind == .movie ? movieFates(staysInSeerr: staysInSeerr) : seriesFates(keeping: keeping, staysInSeerr: staysInSeerr)
    }

    private func movieFates(staysInSeerr: Bool) -> [Fate] {
        let radarr = Fate(place: kind.serviceName, symbol: "film", outcome: String(localized: "Will be removed"), goes: true)
        return [libraryFiles, radarr, seerrFate(keeping: staysInSeerr)].compactMap(\.self)
    }

    /// A whole series: out of Sonarr and Seerr, or staying in both for its next seasons, or in Seerr alone.
    private func seriesFates(keeping: Bool, staysInSeerr: Bool) -> [Fate] {
        let sonarr = Fate(place: kind.serviceName, symbol: "tv", outcome: keeping ? String(localized: "Stays for next seasons") : String(localized: "Will be removed"), goes: !keeping)
        return [libraryFiles, sonarr, seerrFate(keeping: keeping || staysInSeerr)].compactMap(\.self)
    }

    /// One season: its series stays, in Seerr too; only the season's monitoring changes.
    private func seasonFates(_ season: Int) -> [Fate] {
        [libraryFiles, Fate(place: kind.serviceName, symbol: "tv", outcome: String(localized: "\(SeasonDetail.name(season)) not monitored"), goes: false)]
    }

    private var libraryFiles: Fate {
        let outcome = sizeBytes > 0 ? String(localized: "\(Format.bytes(sizeBytes)) will be deleted") : String(localized: "None")
        return Fate(place: String(localized: "Library files"), symbol: "internaldrive", outcome: outcome, goes: sizeBytes > 0)
    }

    /// Only in a home with Seerr.
    private func seerrFate(keeping: Bool) -> Fate? {
        seerr ? Fate(place: "Seerr", symbol: "person.2", outcome: keeping ? String(localized: "Stays") : String(localized: "Will be removed, requests too"), goes: !keeping) : nil
    }

    /// One place a title is in, and what its deletion does there.
    struct Fate: Equatable, Identifiable {
        let place: String
        let symbol: String
        let outcome: String
        let goes: Bool
        var id: String { place }
    }

    /// "Delete movie", "Delete series", or "Delete season".
    var deleteLabel: String { season == nil ? kind.deleteLabel : String(localized: "Delete season") }

    /// A season's torrents that hold another season too.
    var packsStaying: [TitleTorrent] { staying ?? [] }

    /// Whether it can stay in Seerr. Not without files: Seerr, which only sees files go, would show it as requested for good.
    var canStayInSeerr: Bool { seerr && sizeBytes > 0 }

    /// Whether there is a choice to make about its torrents.
    var asksAboutTorrents: Bool { !torrents.isEmpty && torrentsCanGo }

    /// More than where it is: a choice or a note the button would hide at half the screen's height.
    var hasMoreToRead: Bool { !torrents.isEmpty || !packsStaying.isEmpty || nextSeasons || !torrentsNotes.isEmpty }

    /// Why there is no choice, or what Quai can't tell.
    var torrentsNotes: [String] {
        var notes: [String] = []
        if !torrents.isEmpty, !torrentsCanGo {
            notes.append(String(localized: "They keep seeding: their download client can't delete a torrent's files."))
        }
        if othersMaySeed {
            notes.append(torrents.isEmpty
                ? String(localized: "0 torrents found. Any Quai missed keeps seeding.")
                : String(localized: "Quai can't tell whether other torrents seed its files too: any that do stay."))
        }
        return notes
    }

    /// What becomes of the torrents left seeding. Free up space lists them once no one else has their files:
    /// surely so when they alone hold back the size of every file of the title.
    var leaveSeedingNote: String {
        guard let spaceBack, sizeBytes > 0, spaceBack.withTorrents - spaceBack.leaveSeeding == sizeBytes else {
            return String(localized: "Its torrents keep their files")
        }
        return String(localized: "Remove them later in Free up space")
    }

    /// The space surely back when they are left seeding, "0 GB" included; nil when Quai isn't sure.
    var leaveSeedingBack: String? { spaceBack.map { Self.back($0.leaveSeeding) } }

    /// The space surely back when they go too; nil when Quai isn't sure.
    var withTorrentsBack: String? { spaceBack.map { Self.back($0.withTorrents) } }

    private static func back(_ bytes: Double) -> String { bytes > 0 ? Format.bytes(bytes) : String(localized: "0 GB") }
}
