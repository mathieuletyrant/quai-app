import SwiftUI

typealias Release = Components.Schemas.Release
typealias Releases = Components.Schemas.Releases

extension Components.Schemas.Release: Identifiable {
    var id: String { guid }

    /// What names it to Radarr or Sonarr, and whether it may replace the file on disk.
    func grab(replacing: Bool) -> Components.Schemas.GrabRelease {
        .init(guid: guid, indexerId: indexerId, replace: replacing ? true : nil)
    }
}

extension String {
    /// A file's or a release's name, free to go to the next line after each of its dots.
    var breakingAfterDots: String { replacingOccurrences(of: ".", with: ".\u{200B}") }
}

extension Releases {
    /// "3 packs left out", and why; nil with none, or from a Quai Home that doesn't count them.
    var packsNotice: (title: String, reason: String)? {
        guard let packsLeftOut, packsLeftOut > 0 else { return nil }
        let reason = packsLeftOut == 1
            ? String(localized: "It also holds other episodes, which aren't missing.")
            : String(localized: "They also hold other episodes, which aren't missing.")
        return (String(localized: "\(packsLeftOut) packs left out"), reason)
    }

    /// "42 releases · Best first", "12 of 42 releases · Score" while the rejected are hidden.
    func line(shown: Int, by sort: ReleaseSort) -> String {
        let all = String(localized: "\(items.count) releases")
        let count = shown == items.count ? all : String(localized: "\(shown) of \(all)")
        return "\(count) · \(sort.label)"
    }

    /// Why the service rejected every release, when it is the same for all of them: said once, not on each row.
    /// Empty when they have nothing in common, or when one isn't rejected.
    var sharedRejections: [String] {
        guard items.count > 1, items.allSatisfy(\.rejected), let first = items.first else { return [] }
        return first.rejections.filter { reason in items.allSatisfy { $0.rejections.contains(reason) } }
    }

    /// Whether a release's Grab is greyed: rejected, unless they all are for a same reason, said over the list. Every
    /// Grab is then alike: one grey among them would pass for the only one rejected.
    func greysGrab(of release: Release) -> Bool { release.rejected && sharedRejections.isEmpty }

    /// What is said of them all, when the service rejected every one: on top of the list with what they share, or
    /// in its place while the rejected are hidden.
    func allRejected(by service: String) -> (title: String, reason: String)? {
        guard !items.isEmpty, items.allSatisfy(\.rejected) else { return nil }
        let title = items.count == 1 ? String(localized: "\(service) rejected it") : String(localized: "\(service) rejected them all")
        let shared = items.count == 1 ? items[0].rejections : sharedRejections
        return (title, shared.isEmpty ? String(localized: "Each for its own reason.") : shared.joined(separator: "\n"))
    }

    /// What to confirm before grabbing a release: that it replaces a file, that something is already
    /// downloading, that the service rejected it, or several at once. Nil: grabbed at once.
    func question(grabbing release: Release, from service: String) -> String? {
        let why = release.rejections.joined(separator: " · ")
        let rejected = why.isEmpty ? String(localized: "\(service) rejected it") : String(localized: "\(service) rejected it: \(why)")
        let rejection = release.rejected ? rejected : nil
        let doubled = downloading == true ? String(localized: "\(service) is already downloading one.") : nil
        let replacement = replaces == true ? String(localized: "It replaces the file on disk.") : nil
        let reasons = [replacement, doubled, rejection].compactMap(\.self)
        return reasons.isEmpty ? nil : reasons.joined(separator: "\n")
    }
}

extension Release {
    /// "+1500", "0", "-50"; nil when the service gives none.
    var signedScore: String? { customFormatScore.map { "\($0 > 0 ? "+" : "")\($0)" } }

    /// "Freeleech", "Freeleech 50%"; nil when the tracker counts all of it, or doesn't say.
    var freeleechLabel: String? {
        guard let freeleechPercent, freeleechPercent > 0 else { return nil }
        guard freeleechPercent < 100 else { return String(localized: "Freeleech") }
        return String(localized: "Freeleech \(Format.percent(Double(freeleechPercent) / 100))")
    }

    /// What tells it from the others of its title: its name from its episodes on, or after its year, with spaces for
    /// its dots: "MULTi 1080p WEB-DL DDP5.1 H.264-NTb". The whole name when it has neither.
    var ownName: String {
        // Simple word boundaries: Unicode's see none at the dot of "E10.720p".
        let whole = title[...]
        let episodes = title.firstMatch(of: /\bS\d{1,4}(?:E\d+|\b)/.ignoresCase().wordBoundaryKind(.simple)).map { title[$0.range.lowerBound...] }
        // The last year before its quality: one at the end of the name has nothing of its own after it.
        let quality = title.firstMatch(of: /\b(?:\d{3,4}[pi]|BluRay|BDRip|DVDRip|HDTV|WEB-?(?:DL|Rip))\b/.ignoresCase().wordBoundaryKind(.simple))
        let beforeQuality = title[..<(quality?.range.lowerBound ?? title.endIndex)]
        let afterYear = beforeQuality.matches(of: /\b(?:19|20)\d\d\b/.wordBoundaryKind(.simple)).last.map { title[$0.range.upperBound...] }
        let own = String(episodes ?? afterYear ?? whole)
            // The dots of "5.1" and "H.264" are not spaces.
            .replacing(/([12567])\.([01])\b/.wordBoundaryKind(.simple)) { "\($0.1)\u{0}\($0.2)" }
            .replacing(/\b([HhXx])\.(26\d)/.wordBoundaryKind(.simple)) { "\($0.1)\u{0}\($0.2)" }
            .replacing(/[.\s_]+/, with: " ")
            .replacing("\u{0}", with: ".")
            .trimmingPrefix(/[\s\-)\]]+/)
            .trimmingCharacters(in: .whitespaces)
        return own.isEmpty ? title : own
    }

    /// The indexer without what Prowlarr adds to the name it gives Radarr and Sonarr: "V3X (Prowlarr)".
    var indexerName: String { indexer.replacing(/\s*\(Prowlarr\)$/, with: "") }

    /// "SERQPH", "SERQPH · Internal"; nil when its name says no group and it isn't the tracker's own.
    var groupLabel: String? {
        let parts = [releaseGroup, _internal == true ? String(localized: "Internal") : nil].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// One figure of its row: its symbol and its value, and what VoiceOver says.
    struct Figure: Equatable {
        let systemImage: String
        let value: String
        let spoken: String
    }

    /// Its seeders (none on Usenet), its size and its age.
    var figures: [Figure] {
        let size = Format.bytes(sizeBytes)
        let age = ageHours * 3600
        let old = Format.duration(age)
        return [
            seeders.map { Figure(systemImage: "arrow.up", value: "\($0)", spoken: String(localized: "\($0) seeders")) },
            Figure(systemImage: "internaldrive", value: size, spoken: size),
            Figure(systemImage: "clock", value: Format.duration(age, short: true), spoken: String(localized: "\(old) old")),
        ].compactMap(\.self)
    }

    /// "YggTorrent · English, French", "NZBgeek · Usenet · English"
    var origin: String {
        [indexerName, _protocol == "usenet" ? "Usenet" : "", languages.joined(separator: ", ")]
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// What its page says of a release.
extension Release {
    struct Fact: Equatable {
        let name: String
        let value: String
    }

    /// Its seeders and leechers (none on Usenet), its size and its age.
    var measures: [Fact] {
        [
            seeders.map { Fact(name: String(localized: "Seeders"), value: "\($0)") },
            leechers.map { Fact(name: String(localized: "Leechers"), value: "\($0)") },
            Fact(name: String(localized: "Size"), value: Format.bytes(sizeBytes)),
            Fact(name: String(localized: "Age"), value: Format.duration(ageHours * 3600, short: true)),
        ].compactMap(\.self)
    }

    /// Where it comes from, its languages, who made it, its edition and its custom formats: only what is known.
    var details: [Fact] {
        let source = _protocol == "usenet" ? "\(indexerName) · Usenet" : indexerName
        return [
            (String(localized: "Indexer"), source),
            (String(localized: "Language"), languages.joined(separator: ", ")),
            (String(localized: "Group"), groupLabel ?? ""),
            (String(localized: "Edition"), edition ?? ""),
            (String(localized: "Custom formats"), (customFormats ?? []).joined(separator: "\n")),
        ].filter { !$0.1.isEmpty }.map { Fact(name: $0.0, value: $0.1) }
    }

    /// Its page on the indexer's site; nil when Quai Home gives none.
    var page: URL? { pageUrl.flatMap(URL.init(string:)) }

    /// Why it is rejected, without what is said of every release already; nil when nothing is left to say.
    func rejection(besides shared: [String]) -> String? {
        guard rejected else { return nil }
        guard !rejections.isEmpty else { return String(localized: "Rejected") }
        let own = rejections.filter { !shared.contains($0) }
        return own.isEmpty ? nil : own.joined(separator: "\n")
    }
}

/// The orders an interactive search's releases are listed in.
enum ReleaseSort: String, CaseIterable, Identifiable {
    case best, score, quality, seeders, largest, smallest, newest
    static let storageKey = "releaseSort"
    var id: Self { self }

    var label: String {
        switch self {
        case .best: String(localized: "Best first")
        case .score: String(localized: "Score")
        case .quality: String(localized: "Quality")
        case .seeders: String(localized: "Seeders")
        case .largest: String(localized: "Largest")
        case .smallest: String(localized: "Smallest")
        case .newest: String(localized: "Newest")
        }
    }

    var systemImage: String {
        switch self {
        case .best: "wand.and.stars"
        case .score: "number"
        case .quality: "sparkles.tv"
        case .seeders: "arrow.up.circle"
        case .largest: "arrow.up.left.and.arrow.down.right"
        case .smallest: "arrow.down.right.and.arrow.up.left"
        case .newest: "clock"
        }
    }

    /// `best` is the order Quai Home gives: Radarr's or Sonarr's, the rejected last. The others keep it
    /// for ties; a release that doesn't say (a score, its seeders) goes last.
    func sorted(_ releases: [Release]) -> [Release] {
        guard self != .best else { return releases }
        let ranked = releases.enumerated().map { (release: $0.element, rank: rank(of: $0.element), place: $0.offset) }
        let ordered = ranked.sorted { left, right in
            left.rank == right.rank ? left.place < right.place : left.rank > right.rank
        }
        return ordered.map(\.release)
    }

    /// The higher, the sooner.
    private func rank(of release: Release) -> Double {
        func known(_ value: Int?) -> Double { value.map(Double.init) ?? -.infinity }
        return switch self {
        case .best: 0
        case .score: known(release.customFormatScore)
        case .quality: known(release.qualityWeight)
        case .seeders: known(release.seeders)
        case .largest: release.sizeBytes
        case .smallest: -release.sizeBytes
        case .newest: -release.ageHours
        }
    }
}

/// An interactive search (GLOSSARY): what it is for, the releases found and the one being grabbed.
/// It outlives its page's views: made anew by iOS, they would ask every indexer again and drop the
/// question being asked.
@MainActor @Observable
final class InteractiveSearch: Identifiable {
    /// The fix's id, or the library id of the movie, the season or the episode.
    nonisolated let id: String
    /// "Dune", "Severance · S02E09"
    let title: String
    /// "Radarr"
    let serviceName: String
    private let search: () async throws -> Releases
    private let grab: (Components.Schemas.GrabRelease) async throws -> Void
    private var started = false

    private(set) var releases: Releases?
    private(set) var failure: (title: String, message: String)?
    /// The guid of the release being grabbed.
    private(set) var grabbing: String?
    /// The release asked about before it is grabbed.
    var confirming: Release?
    var hidesRejected = false

    init(
        id: String, title: String, serviceName: String,
        search: @escaping () async throws -> Releases,
        grab: @escaping (Components.Schemas.GrabRelease) async throws -> Void
    ) {
        self.id = id
        self.title = title
        self.serviceName = serviceName
        self.search = search
        self.grab = grab
    }

    /// Asks the indexers, once however often its page appears: it can take up to a minute.
    func start() {
        guard !started else { return }
        started = true
        Task {
            do { releases = try await search() } catch { fail(String(localized: "Couldn't search"), error) }
        }
    }

    /// The releases shown, in this order.
    func shown(by sort: ReleaseSort) -> [Release] {
        sort.sorted((releases?.items ?? []).filter { !hidesRejected || !$0.rejected })
    }

    /// Grabs it at once, or asks first. `done` once it is grabbed.
    func pick(_ release: Release, done: @escaping () -> Void) {
        if releases?.question(grabbing: release, from: serviceName) == nil {
            grab(release, done: done)
        } else {
            confirming = release
        }
    }

    func grab(_ release: Release, done: @escaping () -> Void) {
        grabbing = release.guid
        let picked = release.grab(replacing: releases?.replaces == true)
        Task {
            do {
                try await Felt.result(await grab(picked))
                done()
            } catch {
                fail(String(localized: "Couldn't grab it"), error)
            }
            grabbing = nil
        }
    }

    private func fail(_ title: String, _ error: Error) {
        guard let message = error.message(replacing: failure?.message) else { return }
        failure = (title, message)
    }
}

/// What was grabbed from a title's page since it was opened, by the library id searched for: its searches
/// aren't offered again until the page is opened again. A season's says nothing of each episode: the
/// release picked may bring only one.
struct Grabbed {
    private(set) var ids: Set<String> = []

    mutating func insert(_ id: String) { ids.insert(id) }

    func has(_ id: String) -> Bool { ids.contains(id) }

    /// A season grabbed as one, or each of its missing episodes.
    func has(allOf season: SeasonDetail) -> Bool {
        if has(season.id) { return true }
        let missing = season.listed.filter(season.misses)
        return !missing.isEmpty && missing.allSatisfy { $0.id.map(has) == true }
    }

    /// The whole title: the movie, or every season that misses something.
    func has(allOf detail: TitleDetail) -> Bool {
        if has(detail.id) { return true }
        let wanting = (detail.seasons ?? []).filter { !$0.missing.isEmpty }
        return !wanting.isEmpty && wanting.allSatisfy { has(allOf: $0) }
    }
}

extension View {
    /// The page of an interactive search, open while there is one; `grabbed` is given the search's id.
    /// Over the whole screen: in a sheet over a title's own, iOS makes it again at the first touch, which is lost.
    func interactiveSearchPage(_ search: Binding<InteractiveSearch?>, grabbed: @escaping (String) -> Void = { _ in }) -> some View {
        fullScreenCover(item: search) { opened in
            ReleasesPage(interactive: opened) { grabbed(opened.id) }
        }
    }
}
