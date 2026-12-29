import Foundation

/// How the Library orders its titles, kept on the iPhone.
enum LibrarySort: String, CaseIterable, Identifiable {
    case recent, title, year, rating, size
    static let storageKey = "librarySort"
    /// Until the iPhone chooses: A to Z, with the index down the edge.
    static let standard = LibrarySort.title
    var id: Self { self }

    var label: String {
        switch self {
        case .recent: String(localized: "Recently added")
        case .title: String(localized: "Title")
        case .year: String(localized: "Year")
        case .rating: String(localized: "Rating")
        case .size: String(localized: "Size on disk")
        }
    }

    var systemImage: String {
        switch self {
        case .recent: "clock"
        case .title: "textformat"
        case .year: "calendar"
        case .rating: "star"
        case .size: "internaldrive"
        }
    }

    /// Newest, A to Z, latest year, best rated or largest first; ties keep the order Quai Home gave (newest first).
    func sorted(_ items: [LibraryItem]) -> [LibraryItem] {
        // Each title's A to Z form is worked out once, not at each of the n log n comparisons.
        let titles = self == .title ? items.map(\.sortTitle) : []
        return items.indices.sorted { left, right in
            switch comparison(left, right, of: items, titles: titles) {
            case .orderedAscending: true
            case .orderedDescending: false
            case .orderedSame: left < right
            }
        }.map { items[$0] }
    }

    private func comparison(_ left: Int, _ right: Int, of items: [LibraryItem], titles: [String]) -> ComparisonResult {
        switch self {
        case .recent: descending(items[left].addedAt ?? 0, items[right].addedAt ?? 0)
        case .title: titles[left].localizedStandardCompare(titles[right])
        // A title without a year goes last.
        case .year: descending(items[left].year ?? Int.min, items[right].year ?? Int.min)
        // A title nobody rated goes last.
        case .rating: descending(items[left].rating ?? 0, items[right].rating ?? 0)
        case .size: descending(items[left].sizeBytes, items[right].sizeBytes)
        }
    }

    private func descending<T: Comparable>(_ left: T, _ right: T) -> ComparisonResult {
        left == right ? .orderedSame : (left > right ? .orderedAscending : .orderedDescending)
    }
}

/// How the Library shows its titles, kept on the iPhone: a grid of posters, the same with small
/// posters (GLOSSARY: Small posters), or a card per title.
enum LibraryLayout: String, CaseIterable, Identifiable {
    case posters, smallPosters, list
    static let storageKey = "libraryLayout"
    var id: Self { self }

    var label: String {
        switch self {
        case .posters: String(localized: "Posters")
        case .smallPosters: String(localized: "Small posters")
        case .list: String(localized: "List")
        }
    }

    var systemImage: String {
        switch self {
        case .posters: "square.grid.3x2"
        case .smallPosters: "square.grid.3x3"
        case .list: "list.bullet.rectangle"
        }
    }

    /// Whether the poster facts chosen show: a card already says them.
    var showsPosterFacts: Bool { self != .list }
}

/// What a poster of the Library can say of its title, over its image (GLOSSARY: Poster facts), in
/// the order it says it.
enum PosterFact: String, CaseIterable, Identifiable {
    case rating, size, quality, episodes
    var id: Self { self }

    var label: String {
        switch self {
        case .rating: String(localized: "Rating")
        case .size: String(localized: "Size on disk")
        case .quality: String(localized: "Quality")
        case .episodes: String(localized: "Episodes")
        }
    }

    /// "★ 8.1", "18.7 GB", "1080p", "8 of 10"; nil when the title has none.
    func text(of item: LibraryItem) -> String? {
        switch self {
        case .rating: Rating.label(item.rating)
        case .size: item.sizeBytes > 0 ? Format.bytes(item.sizeBytes) : nil
        case .quality: item.shortQuality
        case .episodes: item.episodes.flatMap { $0.total > 0 ? String(localized: "\($0.have) of \($0.total)") : nil }
        }
    }

    /// The same, as VoiceOver says it.
    func spoken(of item: LibraryItem) -> String? {
        guard let text = text(of: item) else { return nil }
        return switch self {
        case .rating: String(localized: "Rated \(String(text.dropFirst(2)))")
        case .size: String(localized: "\(text) on disk")
        case .quality: text
        case .episodes: String(localized: "\(text) episodes")
        }
    }
}

/// The poster facts this iPhone chose, kept as their names ("rating,size"): none until it chooses.
struct PosterFacts: RawRepresentable, Equatable {
    static let storageKey = "libraryPosterFacts"
    private(set) var chosen: Set<PosterFact> = []

    init(_ chosen: Set<PosterFact> = []) { self.chosen = chosen }

    /// A name this version doesn't know is left out.
    init(rawValue: String) { chosen = Set(rawValue.split(separator: ",").compactMap { PosterFact(rawValue: String($0)) }) }

    var rawValue: String { inOrder.map(\.rawValue).joined(separator: ",") }

    private var inOrder: [PosterFact] { PosterFact.allCases.filter(chosen.contains) }

    subscript(fact: PosterFact) -> Bool {
        get { chosen.contains(fact) }
        set { if newValue { chosen.insert(fact) } else { chosen.remove(fact) } }
    }

    /// Those the title has, in order.
    func of(_ item: LibraryItem) -> [PosterFact] { inOrder.filter { $0.text(of: item) != nil } }
}

extension LibraryItem {
    /// A small poster as VoiceOver says it, nothing being written under it: the title, what the
    /// posters' caption says, where it stands, then the facts chosen.
    func spokenPoster(facts: PosterFacts, caption: String? = nil, locale: Locale = .current) -> String {
        ([title, caption ?? gridCaption(locale: locale), spokenStatus] + facts.of(self).compactMap { $0.spoken(of: self) })
            .joined(separator: ", ")
    }

    private var spokenStatus: String {
        switch status {
        case .available: String(localized: "On disk")
        case .downloading: progress.map { String(localized: "Downloading, \(Format.percent($0))") } ?? String(localized: "Downloading")
        case .wanted, .notAvailable, .notMonitored: statusPill.text
        }
    }

    /// The file's resolution, all a poster has room for: "1080p" for "Bluray-1080p"; a quality
    /// named without one stays whole ("SDTV", "BR-DISK").
    var shortQuality: String? {
        quality.map { name in
            name.firstMatch(of: /(\d+p)$/).map { String($0.1) } ?? name
        }
    }

    /// The title as the A to Z order reads it.
    var sortTitle: String { SortTitle.of(title) }

    /// Its letter in the A to Z index: "#" for a digit or a sign, "E" for "Été".
    var indexLetter: String {
        guard let first = sortTitle.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).first,
              first.isLetter, first.isASCII else { return "#" }
        return String(first).uppercased()
    }

    /// Whether a search typed in the Library finds it: in its title, any case or accent, or its year.
    func matches(_ search: String) -> Bool {
        let text = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return true }
        if let year, String(year) == text { return true }
        return title.range(of: text, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }

    /// "1h 36m", "45m".
    var runtimeLabel: String? { Format.runtime(runtimeMinutes) }
}

/// A title as the A to Z order reads it, wherever titles are sorted (the Library, Spotted).
enum SortTitle {
    /// Leading articles a title sorts without, in English and French: "The Bear" sorts as "Bear".
    private static let articles = ["the ", "a ", "an ", "le ", "la ", "les ", "l'", "l’", "un ", "une "]

    static func of(_ title: String) -> String {
        let lowered = title.lowercased()
        guard let article = articles.first(where: { lowered.hasPrefix($0) && lowered.count > $0.count }) else {
            return title
        }
        return String(title.dropFirst(article.count))
    }
}

/// The A to Z index beside a list sorted by title: the letters its titles start with, in order.
enum LibraryIndex {
    static func letters(of items: [LibraryItem]) -> [String] {
        var seen: [String] = []
        for letter in items.map(\.indexLetter) where !seen.contains(letter) { seen.append(letter) }
        return seen.sorted { left, right in
            // "#" first, as iOS's own indexes put it.
            left == "#" ? right != "#" : (right == "#" ? false : left < right)
        }
    }

    /// The title the index scrolls to for a letter: the first that starts with it.
    static func firstTitle(for letter: String, in items: [LibraryItem]) -> LibraryItem.ID? {
        items.first { $0.indexLetter == letter }?.id
    }
}

/// What the Library shows, kept between two drawings of its screen. Sorting thousands of titles
/// on each keystroke, tap or new reading would stall the scrolling, so each part is worked out again
/// only when what it comes from changes. Comparing the same library costs nothing while its storage
/// is shared, and Observation keeps an equal library it reads again.
@MainActor
final class LibraryShown {
    /// What the shown titles come from.
    struct Query: Equatable {
        var items: [LibraryItem]
        var scope: KindFilter
        var filter: LibraryFilter
        var sort: LibrarySort
        var search: String
    }

    private struct Scoped {
        let items: [LibraryItem]
        let scope: KindFilter
        let titles: [LibraryItem]
    }

    private struct Counted {
        let items: [LibraryItem]
        let filter: LibraryFilter
        let search: String
        let counts: [KindFilter: Int]
    }

    private var scoped: Scoped?
    private var shown: (query: Query, titles: [LibraryItem])?
    private var counted: Counted?
    private var indexed: (titles: [LibraryItem], letters: [String])?

    /// The scope's titles, whatever the filter, in Quai Home's order.
    func inScope(_ items: [LibraryItem], _ scope: KindFilter) -> [LibraryItem] {
        if let scoped, scoped.scope == scope, scoped.items == items { return scoped.titles }
        let titles = scope.apply(items)
        scoped = Scoped(items: items, scope: scope, titles: titles)
        return titles
    }

    /// The titles shown: in the scope, kept by the filter and the search, in the order chosen.
    func titles(_ query: Query) -> [LibraryItem] {
        if let shown, shown.query == query { return shown.titles }
        let kept = inScope(query.items, query.scope).filter { query.filter.includes($0) && $0.matches(query.search) }
        let titles = query.sort.sorted(kept)
        shown = (query, titles)
        return titles
    }

    /// How many titles each kind would show under this filter and search; none until the library is
    /// read (`nil`), when a 0 would say it is empty.
    func counts(of items: [LibraryItem]?, filter: LibraryFilter, search: String) -> [KindFilter: Int] {
        guard let items else { return [:] }
        if let counted, counted.filter == filter, counted.search == search, counted.items == items { return counted.counts }
        let kept = items.filter { filter.includes($0) && $0.matches(search) }
        let counts = Dictionary(uniqueKeysWithValues: KindFilter.allCases.map { ($0, $0.apply(kept).count) })
        counted = Counted(items: items, filter: filter, search: search, counts: counts)
        return counts
    }

    /// The letters of the A to Z index beside these titles.
    func letters(of titles: [LibraryItem]) -> [String] {
        if let indexed, indexed.titles == titles { return indexed.letters }
        let letters = LibraryIndex.letters(of: titles)
        indexed = (titles, letters)
        return letters
    }
}

/// Languages as people read them: "French, English" for `["fr", "en"]`.
enum Languages {
    static func names(_ codes: [String], locale: Locale = .current) -> String? {
        guard !codes.isEmpty else { return nil }
        return codes.map { code in
            // "pt-BR" is named with its region, which a language code's name leaves out.
            let known = code.contains("-") ? locale.localizedString(forIdentifier: code) : locale.localizedString(forLanguageCode: code)
            guard let name = known, name.lowercased() != code else {
                return code.uppercased()
            }
            return name.prefix(1).uppercased() + name.dropFirst()
        }.joined(separator: ", ")
    }
}

extension [Components.Schemas.LibraryService] {
    /// The services that didn't answer, over the titles of the others: "Radarr didn't answer: its titles are missing. …"
    var titlesMissing: String {
        let names = map { $0 == .radarr ? "Radarr" : "Sonarr" }
        // Radarr and Sonarr are all there is: one of them, or both.
        if names.count > 1 {
            return String(localized: "\(names[0]) and \(names[1]) didn't answer: their titles are missing. Pull to try again.")
        }
        let name = names.first ?? ""
        return String(localized: "\(name) didn't answer: its titles are missing. Pull to try again.")
    }
}
