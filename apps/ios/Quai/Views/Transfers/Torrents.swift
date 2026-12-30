import Foundation

typealias Torrent = Components.Schemas.Torrent
typealias Torrents = Components.Schemas.Torrents
typealias TorrentAction = Components.Schemas.TorrentAction

/// What Transfers asks of a torrent, from a swipe on its row or its long press.
extension TorrentAction {
    var label: String {
        switch self {
        case .pause: String(localized: "Pause")
        case .resume: String(localized: "Resume")
        case .remove: String(localized: "Remove")
        }
    }

    var systemImage: String {
        switch self {
        case .pause: "pause.fill"
        case .resume: "play.fill"
        case .remove: "trash"
        }
    }

    /// Over why it wasn't done.
    var failureTitle: String {
        switch self {
        case .pause: String(localized: "Can't pause the torrent")
        case .resume: String(localized: "Can't resume the torrent")
        case .remove: String(localized: "Can't remove the torrent")
        }
    }
}

/// The edge of a torrent's row a swipe starts from.
enum TorrentEdge { case leading, trailing }

/// Which torrents Transfers shows: a choice among a few.
enum TorrentFilter: String, CaseIterable, Identifiable {
    case all, downloading, seeding, stopped
    var id: Self { self }

    var title: String {
        switch self {
        case .all: String(localized: "All.torrents", defaultValue: "All")
        case .downloading: String(localized: "Downloading")
        case .seeding: String(localized: "Seeding")
        case .stopped: String(localized: "Stopped.torrents", defaultValue: "Stopped")
        }
    }

    /// Stopped: paused, or unable to go on.
    func keeps(_ torrent: Torrent) -> Bool {
        switch self {
        case .all: true
        case .downloading: torrent.state == .downloading
        case .seeding: torrent.state == .seeding
        case .stopped: torrent.state == .paused || torrent.state == .error
        }
    }

    /// What Transfers says when it keeps none, or none the search finds.
    func noneLine(search: String = "") -> String {
        let text = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty { return String(localized: "No torrent matches \u{201C}\(text)\u{201D}.") }
        return switch self {
        case .all: String(localized: "The download clients have no torrent.")
        case .downloading: String(localized: "Nothing downloads right now.")
        case .seeding: String(localized: "Nothing seeds right now.")
        case .stopped: String(localized: "Nothing is stopped.")
        }
    }
}

/// The order Transfers lists its torrents in, kept on the iPhone.
enum TorrentSort: String, CaseIterable, Identifiable {
    case activity, added, name, size, ratio, progress
    static let storageKey = "torrentSort"
    var id: Self { self }

    var label: String {
        switch self {
        case .activity: String(localized: "Activity")
        case .added: String(localized: "Recently added")
        case .name: String(localized: "Name")
        case .size: String(localized: "Size")
        case .ratio: String(localized: "Ratio")
        case .progress: String(localized: "Progress")
        }
    }

    var systemImage: String {
        switch self {
        case .activity: "arrow.up.arrow.down"
        case .added: "clock"
        case .name: "textformat"
        case .size: "internaldrive"
        case .ratio: "divide"
        case .progress: "chart.bar.fill"
        }
    }

    /// What a torrent is sorted by, the smallest first. Activity: what comes down, the fastest first,
    /// then what goes up, then what still has to download, the stopped last. Progress: the least done first.
    func keys(_ torrent: Torrent) -> [Double] {
        switch self {
        case .activity: [Double(torrent.activityRank), -torrent.activitySpeed, -(torrent.addedAt ?? 0)]
        case .added: [-(torrent.addedAt ?? 0)]
        case .name: []
        case .size: [-torrent.sizeBytes]
        case .ratio: [-torrent.ratio]
        case .progress: [torrent.progress]
        }
    }
}

/// One title's torrents, shown alone in Transfers: opened from its page.
struct TorrentFocus: Hashable {
    let title: String
    /// Lowercase, as Quai Home gives them.
    let hashes: Set<String>
}

extension Torrent: Identifiable {
    /// A hash may be in two download clients, or in two instances (GLOSSARY) of one.
    var id: String { "\(clientId):\(hash)" }

    fileprivate var clientId: String { instance?.id ?? client.rawValue }
    /// The download client that has it, as Quai Home names it. Its service's name is temporary (docs/temporary-code.md):
    /// a Quai Home from before several instances says none.
    var clientName: String { instance?.name ?? ServiceLook.name(client.rawValue) }

    fileprivate var activityRank: Int {
        if down > 0 { return 0 }
        if up > 0 { return 1 }
        switch state {
        case .downloading: return 2
        case .seeding: return 3
        case .paused, .error: return 4
        }
    }

    /// The speed its rank goes by: down while it takes, up while it only sends.
    fileprivate var activitySpeed: Double { down > 0 ? down : up }

    /// What it does now: "42% · ↓ 8.4 MB/s · ≈ 12 min", "Seeding · ↑ 31 kB/s", "Paused · 42%", "Error".
    var stateLine: String {
        let done = progress < 1 ? Format.percent(progress) : nil
        let takes = down > 0 ? "↓ \(Format.speed(down))" : nil
        let sends = up > 0 ? "↑ \(Format.speed(up))" : nil
        let parts: [String?] = switch state {
        case .downloading: [Format.percent(progress), takes, sends, remainingSeconds.map(Format.remaining)]
        case .seeding: [String(localized: "Seeding"), sends]
        case .paused: [String(localized: "Paused"), done]
        case .error: [String(localized: "Error"), done]
        }
        return parts.compactMap(\.self).joined(separator: " · ")
    }

    /// "9.2 GB · ratio 2.41 · c411.org", and the download client's name in a home with several.
    /// No ratio for SABnzbd's or NZBGet's: Usenet sends nothing back.
    func detail(namesClient: Bool, locale: Locale = .current) -> String {
        let parts = [
            Format.bytes(sizeBytes),
            client == .sabnzbd || client == .nzbget ? nil : String(localized: "ratio \(Format.ratio(ratio, locale: locale))"),
            tracker,
            namesClient ? clientName : nil,
        ]
        return parts.compactMap(\.self).joined(separator: " · ")
    }

    /// Whether a search typed in Transfers finds it: in its name or its tracker, any case or accent.
    func matches(_ search: String) -> Bool {
        let text = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return true }
        return [name, tracker].contains { $0?.range(of: text, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    }

    /// Pause while it downloads or seeds, Resume once it is stopped; Remove where its client takes a
    /// torrent out with its files.
    var actions: [TorrentAction] {
        [state == .paused || state == .error ? .resume : .pause] + (removable ? [.remove] : [])
    }

    /// The ones a swipe from an edge of its row offers: Pause or Resume from the leading edge, Remove from the
    /// trailing one, as iOS deletes.
    func actions(swiped edge: TorrentEdge) -> [TorrentAction] {
        actions.filter { ($0 == .remove) == (edge == .trailing) }
    }

    /// Its name, cut at its dots when it takes two lines: a release's name has no space, and would be hyphenated
    /// mid-word ("MUL-Ti").
    var wrappingName: String { name.replacingOccurrences(of: ".", with: ".\u{200B}") }

    /// Its bar is drawn while it hasn't everything.
    var showsProgress: Bool { progress < 1 }
}

extension [Torrent] {
    /// The ones a filter keeps and the search finds, of a title's alone when one is in focus, in the order
    /// chosen. Ties go by name, then by hash: the list never shuffles between two reads.
    func shown(_ filter: TorrentFilter, focus: TorrentFocus? = nil, search: String = "", by sort: TorrentSort) -> [Torrent] {
        self.filter { filter.keeps($0) && (focus?.hashes.contains($0.hash) ?? true) && $0.matches(search) }
            .map { (keys: sort.keys($0), torrent: $0) }
            .sorted { one, other in
                if one.keys != other.keys { return one.keys.lexicographicallyPrecedes(other.keys) }
                let names = one.torrent.name.localizedStandardCompare(other.torrent.name)
                return names == .orderedSame ? one.torrent.id < other.torrent.id : names == .orderedAscending
            }
            .map(\.torrent)
    }

    /// "214 torrents · ↓ 12.4 MB/s · ↑ 1.1 MB/s": how many, and what they take and send together.
    var summary: String {
        let down = reduce(0) { $0 + $1.down }, up = reduce(0) { $0 + $1.up }
        let torrents = String(localized: "\(count) torrents")
        return "\(torrents) · ↓ \(Format.speed(down)) · ↑ \(Format.speed(up))"
    }

    /// Several download clients have them: each row says which.
    var namesClient: Bool { Set(map(\.clientId)).count > 1 }
}

extension Torrents {
    /// "Deluge didn't answer: the torrents it has aren't shown."; nil when every client answered.
    var unavailableLine: String? {
        let clients = unavailableNames ?? unavailable.map { ServiceLook.name($0.rawValue) }
        guard !clients.isEmpty else { return nil }
        let names = clients.joined(separator: ", ")
        if clients.count == 1 { return String(localized: "\(names) didn't answer: the torrents it has aren't shown.") }
        return String(localized: "\(names) didn't answer: the torrents they have aren't shown.")
    }
}
