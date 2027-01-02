import Foundation

typealias Torrent = Components.Schemas.Torrent
typealias Torrents = Components.Schemas.Torrents
typealias TorrentAction = Components.Schemas.TorrentAction
typealias JobPriority = Components.Schemas.JobPriority

extension JobPriority {
    var title: String {
        switch self {
        case .veryHigh: String(localized: "Very high")
        case .high: String(localized: "High.priority", defaultValue: "High")
        case .normal: String(localized: "Normal")
        case .low: String(localized: "Low.priority", defaultValue: "Low")
        case .veryLow: String(localized: "Very low")
        }
    }

    /// Normal is the usual case. Only a different priority takes space on the row.
    var caption: String? {
        switch self {
        case .veryHigh: String(localized: "Very high priority")
        case .high: String(localized: "High priority")
        case .normal: nil
        case .low: String(localized: "Low priority")
        case .veryLow: String(localized: "Very low priority")
        }
    }
}

extension Components.Schemas.Service {
    var isUsenet: Bool { self == .sabnzbd || self == .nzbget }
}

private func isUsenet(_ client: String) -> Bool {
    Components.Schemas.Service(rawValue: client)?.isUsenet == true
}

/// What Transfers lists, even when the clients have nothing in their queues.
enum TransferKind {
    case torrents, jobs, mixed

    init(_ services: [ServiceState], read: Torrents? = nil) {
        var usenet = Set(services.filter(\.isDownloadClient).map(\.service.isUsenet))
        // Before Services answers, the list also names clients that didn't answer.
        if usenet.isEmpty, let read {
            usenet.formUnion(read.torrents.map(\.isJob))
            usenet.formUnion(read.unavailable.map { isUsenet($0.rawValue) })
        }
        if usenet == [true] { self = .jobs }
        else if usenet == [false] { self = .torrents }
        else { self = .mixed }
    }

    var filters: [TorrentFilter] {
        self == .jobs ? [.all, .downloading, .processing, .stopped] : [.all, .downloading, .seeding, .stopped]
    }
    var sorts: [TorrentSort] { TorrentSort.allCases.filter { self != .jobs || $0 != .ratio } }

    /// Keep a saved ratio order for the next time torrents are shown.
    func sort(_ saved: TorrentSort) -> TorrentSort { sorts.contains(saved) ? saved : .activity }

    func noMatch(_ text: String) -> String {
        switch self {
        case .jobs: String(localized: "No job matches “\(text)”.")
        case .mixed: String(localized: "No transfer matches “\(text)”.")
        case .torrents: String(localized: "No torrent matches \u{201C}\(text)\u{201D}.")
        }
    }

    var emptyTitle: String {
        switch self {
        case .torrents: String(localized: "No torrent")
        case .jobs: String(localized: "No jobs")
        case .mixed: String(localized: "No transfers")
        }
    }
}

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

    var jobFailureTitle: String {
        switch self {
        case .pause: String(localized: "Can't pause the job")
        case .resume: String(localized: "Can't resume the job")
        case .remove: String(localized: "Can't remove the job")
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
    case all, downloading, seeding, processing, stopped
    var id: Self { self }

    func title(for kind: TransferKind) -> String {
        switch (self, kind) {
        case (.all, .jobs): String(localized: "All.jobs", defaultValue: "All")
        case (.all, _): String(localized: "All.torrents", defaultValue: "All")
        case (.downloading, _): String(localized: "Downloading")
        case (.seeding, _): String(localized: "Seeding")
        case (.processing, _): String(localized: "Processing")
        case (.stopped, .jobs): String(localized: "Paused")
        case (.stopped, _): String(localized: "Stopped.torrents", defaultValue: "Stopped")
        }
    }

    /// Stopped: paused, or unable to go on.
    func keeps(_ torrent: Torrent, kind: TransferKind = .jobs) -> Bool {
        switch self {
        case .all: true
        case .downloading: torrent.state == .downloading && (kind == .mixed || torrent.jobStage == nil)
        case .processing: torrent.isProcessing
        case .seeding: torrent.state == .seeding
        case .stopped: torrent.state == .paused || torrent.state == .error
        }
    }

    /// What Transfers says when it keeps none, or none the search finds.
    func noneLine(search: String = "", kind: TransferKind = .torrents) -> String {
        let text = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty { return kind.noMatch(text) }
        return switch (self, kind) {
        case (.all, .jobs): String(localized: "The queue is empty.")
        case (.all, .mixed): String(localized: "There are no transfers.")
        case (.all, .torrents): String(localized: "The download clients have no torrent.")
        case (.downloading, _): String(localized: "Nothing downloads right now.")
        case (.processing, _): String(localized: "Nothing is processing.")
        case (.seeding, _): String(localized: "Nothing seeds right now.")
        case (.stopped, .jobs): String(localized: "Nothing is paused.")
        case (.stopped, _): String(localized: "Nothing is stopped.")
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
        case .progress: [torrent.isProcessing ? (torrent.stageProgress ?? 1) : torrent.progress]
        }
    }
}

/// One title's torrents, shown alone in Transfers: opened from its page.
struct TorrentFocus: Hashable {
    let title: String
    /// Lowercase, as Quai Home gives them.
    let hashes: Set<String>
}

extension Components.Schemas.JobStage {
    var title: String {
        switch self {
        case .queued: String(localized: "Queued")
        case .waiting: String(localized: "Waiting to process")
        case .verifying: String(localized: "Verifying")
        case .repairing: String(localized: "Repairing")
        case .unpacking: String(localized: "Unpacking")
        case .moving: String(localized: "Moving")
        case .runningScript: String(localized: "Running script")
        case .processing: String(localized: "Processing")
        }
    }
}

extension Torrent: Identifiable {
    /// A hash may be in two download clients, or in two instances (GLOSSARY) of one.
    var id: String { "\(clientId):\(hash)" }

    var isJob: Bool { isUsenet(client.rawValue) }

    fileprivate var clientId: String { instance?.id ?? client.rawValue }
    /// The download client that has it, as Quai Home names it. Its service's name is temporary (docs/temporary-code.md):
    /// a Quai Home from before several instances says none.
    var clientName: String { instance?.name ?? ServiceLook.name(client.rawValue) }

    var isProcessing: Bool { jobStage != nil && jobStage != .queued }

    var jobPriority: PriorityPayload? {
        guard isJob, !isProcessing, instance != nil, let priority, priority.choices.contains(priority.current) else { return nil }
        return priority
    }

    func changingPriority(to level: JobPriority) -> Components.Schemas.JobPriorityChange? {
        guard let priority = jobPriority, level != priority.current, priority.choices.contains(level),
              let instance, let service = Components.Schemas.TorrentRef.ClientPayload(rawValue: client.rawValue) else { return nil }
        let job = Components.Schemas.TorrentRef(client: service, instance: instance.id, hash: hash)
        return .init(job: job, from: priority.current, to: level)
    }

    fileprivate var activityRank: Int {
        if isProcessing { return 1 }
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
        if let jobStage {
            guard let displayProgress else { return jobStage.title }
            return "\(jobStage.title) · \(Format.percent(displayProgress))"
        }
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
            jobPriority?.current.caption,
            isJob ? nil : String(localized: "ratio \(Format.ratio(ratio, locale: locale))"),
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
        if isProcessing { return [] }
        return [state == .paused || state == .error ? .resume : .pause] + (removable ? [.remove] : [])
    }

    /// The ones a swipe from an edge of its row offers: Pause or Resume from the leading edge, Remove from the
    /// trailing one, as iOS deletes.
    func actions(swiped edge: TorrentEdge) -> [TorrentAction] {
        actions.filter { ($0 == .remove) == (edge == .trailing) }
    }

    /// Its name, cut at its dots when it takes two lines: a release's name has no space, and would be hyphenated
    /// mid-word ("MUL-Ti").
    var wrappingName: String { name.replacingOccurrences(of: ".", with: ".\u{200B}") }

    /// Downloaded bytes say nothing about how far a repair or an unpack has got.
    var displayProgress: Double? {
        if isProcessing { return stageProgress }
        if jobStage == .queued, progress == 0 { return nil }
        return progress < 1 ? progress : nil
    }

    var showsProgress: Bool { displayProgress != nil }
}

extension [Torrent] {
    func showsEmptyMessage(for shown: [Torrent], unavailable: String?) -> Bool {
        shown.isEmpty && (!isEmpty || unavailable == nil)
    }

    /// A service tile opens one instance, even when another has the same job id.
    func of(_ client: ServiceState?) -> [Torrent] {
        guard let client else { return self }
        return filter { $0.clientId == client.id }
    }

    /// The ones a filter keeps and the search finds, of a title's alone when one is in focus, in the order
    /// chosen. Ties go by name, then by hash: the list never shuffles between two reads.
    func shown(_ filter: TorrentFilter, kind: TransferKind = .jobs, focus: TorrentFocus? = nil, search: String = "", by sort: TorrentSort) -> [Torrent] {
        self.filter { filter.keeps($0, kind: kind) && (focus?.hashes.contains($0.hash) ?? true) && $0.matches(search) }
            .map { (keys: sort.keys($0), torrent: $0) }
            .sorted { one, other in
                if one.keys != other.keys { return one.keys.lexicographicallyPrecedes(other.keys) }
                let names = one.torrent.name.localizedStandardCompare(other.torrent.name)
                return names == .orderedSame ? one.torrent.id < other.torrent.id : names == .orderedAscending
            }
            .map(\.torrent)
    }

    /// "214 torrents · ↓ 12.4 MB/s · ↑ 1.1 MB/s": how many, and what they take and send together.
    func summary(for kind: TransferKind) -> String {
        let down = reduce(0) { $0 + $1.down }, up = reduce(0) { $0 + $1.up }
        let number = switch kind {
        case .torrents: String(localized: "\(count) torrents")
        case .jobs: String(localized: "\(count) jobs")
        case .mixed: String(localized: "\(count) transfers")
        }
        let speeds = kind == .jobs ? "↓ \(Format.speed(down))" : "↓ \(Format.speed(down)) · ↑ \(Format.speed(up))"
        return "\(number) · \(speeds)"
    }

    /// Several download clients have them: each row says which.
    var namesClient: Bool { Set(map(\.clientId)).count > 1 }
}

extension Torrents {
    func processingNote(for client: ServiceState?) -> String? {
        let missing = processingUnavailable?.filter { client == nil || client?.id == $0.id } ?? []
        guard !missing.isEmpty else { return nil }
        let names = missing.map(\.name).joined(separator: ", ")
        return String(localized: "\(names) didn’t report which jobs are processing.")
    }

    /// "Deluge didn't answer: the torrents it has aren't shown."; nil when every client answered.
    func unavailableLine(for client: ServiceState? = nil) -> String? {
        let clients = unavailableNames ?? unavailable.map { ServiceLook.name($0.rawValue) }
        guard !clients.isEmpty else { return nil }
        if let client {
            return clients.contains(client.name) ? String(localized: "\(client.name) didn't answer.") : nil
        }
        let names = clients.joined(separator: ", ")
        if unavailable.contains(where: { isUsenet($0.rawValue) }) {
            return String(localized: "\(names) didn't answer.")
        }
        if clients.count == 1 { return String(localized: "\(names) didn't answer: the torrents it has aren't shown.") }
        return String(localized: "\(names) didn't answer: the torrents they have aren't shown.")
    }
}
