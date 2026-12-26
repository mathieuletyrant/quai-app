import Foundation

typealias SpottedTitle = Components.Schemas.SpottedTitle
typealias ShareWithoutTitle = Components.Schemas.ShareWithoutTitle

/// A spotted title is listed once: by its title.
extension SpottedTitle: Identifiable {
    var id: String { title.id }
}

extension SpottedTitle: Kinded { var titleKind: Components.Schemas.TitleKind { title.kind } }
extension ShareWithoutTitle: Identifiable {}

extension SpottedTitle {
    /// In library or not, and nothing else (GLOSSARY: Spotted).
    var isInLibrary: Bool { title.state == .available }

    /// A cell as VoiceOver says it: its title, and whether it is in library.
    var spoken: String { "\(title.title), \(isInLibrary ? String(localized: "In library") : String(localized: "Not in library"))" }

    /// Whether a search typed in Spotted finds it: in its title, any case or accent.
    func matches(_ search: String) -> Bool {
        let text = search.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty || title.title.range(of: text, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }
}

extension ShareWithoutTitle {
    /// What its cell says in place of a title (GLOSSARY: Identification).
    var words: String { identification.isIdentifying ? String(localized: "Identifying") : String(localized: "Nothing spotted") }
}

extension Components.Schemas.Spotted {
    /// A Share's Identification is on its way: the list is followed until none is.
    var isIdentifying: Bool { shares.contains { $0.identification.isIdentifying } }

    /// Over the title: "7 titles", "1 title".
    var counted: String { String(localized: "\(items.count) titles") }

    /// Spotarr silent lists nothing: since when.
    var silentText: String {
        guard let since = unavailableSince else { return String(localized: "Pull to try again.") }
        let time = Date(timeIntervalSince1970: since).formatted(date: .omitted, time: .shortened)
        return String(localized: "Since \(time). Pull to try again.")
    }
}

/// How Spotted orders its titles: recently spotted each time it opens, as its Home tile shows them.
enum SpottedSort: String, CaseIterable, Identifiable {
    case recent, title, rating, year
    var id: Self { self }

    var label: String {
        switch self {
        case .recent: String(localized: "Recently spotted")
        case .title: String(localized: "Title")
        case .rating: String(localized: "Rating")
        case .year: String(localized: "Year")
        }
    }

    var systemImage: String {
        switch self {
        case .recent: "clock"
        case .title: "textformat"
        case .rating: "star"
        case .year: "calendar"
        }
    }

    /// Latest spotted, A to Z, best rated or latest year first; ties keep the order Quai Home gave.
    func sorted(_ items: [SpottedTitle]) -> [SpottedTitle] {
        items.indices.sorted { left, right in
            switch comparison(items[left], items[right]) {
            case .orderedAscending: true
            case .orderedDescending: false
            case .orderedSame: left < right
            }
        }.map { items[$0] }
    }

    private func comparison(_ left: SpottedTitle, _ right: SpottedTitle) -> ComparisonResult {
        switch self {
        case .recent: descending(left.spottedAt, right.spottedAt)
        case .title: SortTitle.of(left.title.title).localizedStandardCompare(SortTitle.of(right.title.title))
        // A title nobody rated goes last.
        case .rating: descending(left.title.rating ?? 0, right.title.rating ?? 0)
        // A title without a year goes last.
        case .year: descending(left.title.year ?? Int.min, right.title.year ?? Int.min)
        }
    }

    private func descending<Value: Comparable>(_ left: Value, _ right: Value) -> ComparisonResult {
        left == right ? .orderedSame : (left > right ? .orderedAscending : .orderedDescending)
    }
}

/// Which spotted titles show: everything until the iPhone chooses, then its choice each time Spotted opens.
enum SpottedShow: String, CaseIterable, Identifiable {
    case everything, notInLibrary, inLibrary
    static let storageKey = "spottedShow"
    var id: Self { self }

    var label: String {
        switch self {
        case .everything: String(localized: "Everything")
        case .notInLibrary: String(localized: "Not in library")
        case .inLibrary: String(localized: "In library")
        }
    }

    func includes(_ title: SpottedTitle) -> Bool {
        switch self {
        case .everything: true
        case .notInLibrary: !title.isInLibrary
        case .inLibrary: title.isInLibrary
        }
    }
}

/// A genre or a source to filter by, with how many of the kind's titles have it.
struct SpottedChoice: Equatable, Identifiable {
    let name: String
    let count: Int
    var id: String { name }

    /// In the menu: "Drama · 3".
    var label: String { "\(name) · \(count)" }
}

/// One cell of Spotted: a Share that has no title yet (or never will), or a spotted title.
enum SpottedCell: Equatable, Identifiable {
    case share(ShareWithoutTitle)
    case title(SpottedTitle)

    var id: String {
        switch self {
        case let .share(share): "share:\(share.id)"
        case let .title(spotted): spotted.id
        }
    }

    /// When its Share was sent, epoch seconds.
    var date: Double {
        switch self {
        case let .share(share): share.sharedAt
        case let .title(spotted): spotted.spottedAt
        }
    }
}

/// What Spotted shows of its list: a kind, which titles, a genre, a source, an order and a search.
struct SpottedQuery: Equatable {
    var kind = KindFilter.all
    var show = SpottedShow.everything
    /// One of the titles' genres; nil: any.
    var genre: String?
    /// Where a Share's link comes from ("instagram.com"); nil: any.
    var source: String?
    var sort = SpottedSort.recent
    var search = ""

    /// The genres to choose from: those of the kind's titles, by name, each with its count.
    func genres(of items: [SpottedTitle]) -> [SpottedChoice] {
        choices(kind.apply(items).flatMap { $0.title.genres ?? [] })
    }

    /// The sources to choose from: those of the kind's titles, by name, each with its count.
    func sources(of items: [SpottedTitle]) -> [SpottedChoice] {
        choices(kind.apply(items).map(\.source))
    }

    private func choices(_ names: [String]) -> [SpottedChoice] {
        Dictionary(grouping: names, by: \.self)
            .map { SpottedChoice(name: $0.key, count: $0.value.count) }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// The genre filtered by; nil once no title of the kind has it (its last one deleted, another kind chosen).
    func activeGenre(in items: [SpottedTitle]) -> String? {
        genre.flatMap { genre in genres(of: items).contains { $0.name == genre } ? genre : nil }
    }

    /// The source filtered by; nil once no title of the kind comes from it.
    func activeSource(in items: [SpottedTitle]) -> String? {
        source.flatMap { source in sources(of: items).contains { $0.name == source } ? source : nil }
    }

    /// The titles shown: of the kind, kept by the filters and the search, in the order chosen.
    func titles(of items: [SpottedTitle]) -> [SpottedTitle] {
        let genre = activeGenre(in: items), source = activeSource(in: items)
        let kept = kind.apply(items).filter { item in
            show.includes(item)
                && (genre.map { item.title.genres?.contains($0) == true } ?? true)
                && (source.map { item.source == $0 } ?? true)
                && item.matches(search)
        }
        return sort.sorted(kept)
    }

    /// The Shares without a title shown, the latest first. They have no kind, no genre and no title: a
    /// filter on one of those, or a search, keeps none; a source keeps its own.
    func shares(of list: Components.Schemas.Spotted) -> [ShareWithoutTitle] {
        let searching = !search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        guard kind == .all, show == .everything, activeGenre(in: list.items) == nil, !searching else { return [] }
        guard let source = activeSource(in: list.items) else { return list.shares }
        return list.shares.filter { $0.source == source }
    }

    /// Spotted's cells: the Shares being identified first, then the titles; a Share nothing was spotted in sits
    /// where its date puts it among the titles recently spotted, and after the titles in any other order.
    func cells(of list: Components.Schemas.Spotted) -> [SpottedCell] {
        let shares = shares(of: list)
        let identifying = shares.filter(\.identification.isIdentifying).map(SpottedCell.share)
        let ended = shares.filter { !$0.identification.isIdentifying }.map(SpottedCell.share)
        let titles = titles(of: list.items).map(SpottedCell.title)
        guard sort == .recent else { return identifying + titles + ended }
        let dated = titles + ended
        // Of the same second, the title first: Swift's sort promises no order between equals.
        let latestFirst = dated.indices.sorted { left, right in
            dated[left].date == dated[right].date ? left < right : dated[left].date > dated[right].date
        }
        return identifying + latestFirst.map { dated[$0] }
    }
}

extension [Components.Schemas.LibraryService] {
    /// The services that didn't answer, over the spotted titles: "Radarr didn't answer: its titles read as not in library."
    var inLibraryUnknown: String {
        let names = map { $0 == .radarr ? "Radarr" : "Sonarr" }
        // One sentence for one service, another for several: "its" and "their" don't translate as words.
        if names.count == 1, let name = names.first {
            return String(localized: "\(name) didn't answer: its titles read as not in library. Pull to try again.")
        }
        // "Radarr and Sonarr", joined as the iPhone's language does.
        let all = ListFormatter.localizedString(byJoining: names)
        return String(localized: "\(all) didn't answer: their titles read as not in library. Pull to try again.")
    }
}
