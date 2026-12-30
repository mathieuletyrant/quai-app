import SwiftUI

extension Components.Schemas.SeedingTorrent: Identifiable {
    var id: String { hash }

    /// "ratio 0.53 · seeded 41 days · tracker.c411.org": how far it seeds, for how long (none from a
    /// Quai Home before seed times), and where, last as in Transfers: what a line too short cuts.
    func detail(locale: Locale = .current) -> String {
        let number = ratio.formatted(.number.precision(.fractionLength(2)).locale(locale))
        let shown = String(localized: "ratio \(number)")
        let seeded = seedingSeconds.map { String(localized: "seeded \(Format.duration($0))") }
        return [shown, seeded, tracker].compactMap(\.self).joined(separator: " · ")
    }
}

extension Components.Schemas.SeedingOnlyTitle: Identifiable {
    /// Why Quai is sure, when it isn't simply out of the library.
    var whyText: String? {
        switch why {
        case .unlinked: String(localized: "Cleanuparr found it unlinked")
        case .noFile: String(localized: "in the library without a file")
        case .notInLibrary: nil
        }
    }

    /// Its seed time (GLOSSARY): the shortest of its torrents', the one a tracker may still count on
    /// seeding (often a cross-seed added since: the download client leaves pauses out, so not always the newest);
    /// none from a Quai Home before seed times.
    var seedTime: Double? { torrents.compactMap(\.seedingSeconds).min() }

    /// A series' title names its season or episode after a "·" ("Andor · Season 1"): a TV; a film otherwise.
    var symbol: String { title.contains(" · ") ? "tv" : "film" }

    /// How many torrents hold it, and why: "1 torrent", "2 torrents · Cleanuparr found it unlinked".
    /// Where each seeds, its ratio and seed time unfold in `SeedingTorrents`, one or several alike.
    func detail() -> String {
        let count = String(localized: "\(torrents.count) torrents")
        return [count, whyText].compactMap(\.self).joined(separator: " · ")
    }
}

extension [SeedingOnlyTitle] {
    /// What comes back when they all go.
    var sizeBytes: Double { reduce(0) { $0 + $1.sizeBytes } }

    /// Those with a poster, each poster once: a series' seasons share theirs.
    var eachPosterOnce: [SeedingOnlyTitle] {
        var seen: Set<String> = []
        return filter { title in title.posterUrl.map { seen.insert($0).inserted } ?? false }
    }

    /// The titles ticked after Select all: every one, or none when they all were. One ticked but gone from the
    /// list since doesn't count.
    func allPickedOrNone(after picked: Set<String>) -> Set<String> {
        let ids = Set(map(\.id))
        return ids.isSubset(of: picked) ? [] : ids
    }

    /// The names of every torrent that goes with these titles, one a line; past `limit`, how many more.
    func goingNames(limit: Int = 8) -> String {
        let names = flatMap { $0.torrents.map(\.name) }
        let shown = names.prefix(limit).joined(separator: "\n")
        let more = names.count - limit
        return more > 0 ? shown + "\n" + String(localized: "and \(more) more") : shown
    }
}

extension Components.Schemas.SeedingOnly {
    /// "132 GB only seed, for 5 titles you no longer have"
    var summary: String {
        String(localized: "\(Format.bytes(sizeBytes)) only seed, for \(titlesText) you no longer have")
    }

    /// "5 titles", "1 title"
    var titlesText: String { String(localized: "\(items.count) titles") }

    /// What may be missing, and why; none when everything answered.
    var note: String? {
        let needed = unavailable.filter { $0 != .cleanuparr }
        if !needed.isEmpty {
            let names = (unavailableNames ?? needed.map { ServiceLook.name($0.rawValue) }).joined(separator: String(localized: " and "))
            // Silent, a service keeps the titles of the check before: the note says since when.
            let since = (unavailableSince ?? []).filter { needed.contains($0.service) }.map(\.since).min()
            if let since, !items.isEmpty {
                let time = Date(timeIntervalSince1970: since).formatted(date: .omitted, time: .shortened)
                return String(localized: "\(names) didn't answer since \(time): the titles are as they were then. Tap Refresh to try again.")
            }
            return String(localized: "\(names) didn't answer: nothing is listed, Quai can't be sure what the library holds. Tap Refresh to try again.")
        }
        return unavailable.isEmpty ? nil : String(localized: "Cleanuparr didn't answer: what it found unlinked may be missing.")
    }

    /// "Checked 4 minutes ago": when Quai Home worked the list out; none from a Quai Home before it.
    func checkedText(now: Date = .now, locale: Locale = .current) -> String? {
        guard let checkedAt else { return nil }
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.dateTimeStyle = .named
        let checked = Date(timeIntervalSince1970: checkedAt / 1000)
        // A clock a little ahead of the iPhone's: never "in 3 seconds".
        let ago = formatter.localizedString(for: min(checked, now), relativeTo: now)
        return String(localized: "Checked \(ago)")
    }
}
