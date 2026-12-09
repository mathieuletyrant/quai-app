import Foundation

/// How the Library orders its titles, kept on the iPhone.
enum LibrarySort: String, CaseIterable, Identifiable {
    case recent, title, year, size
    static let storageKey = "librarySort"
    /// Until the iPhone chooses: A to Z, with the index down the edge.
    static let standard = LibrarySort.title
    var id: Self { self }

    var label: String {
        switch self {
        case .recent: "Recently added"
        case .title: "Title"
        case .year: "Year"
        case .size: "Size on disk"
        }
    }

    var systemImage: String {
        switch self {
        case .recent: "clock"
        case .title: "textformat"
        case .year: "calendar"
        case .size: "internaldrive"
        }
    }

    /// Newest, A to Z, latest year or largest first; ties keep the order Quai Home gave (newest first).
    func sorted(_ items: [LibraryItem]) -> [LibraryItem] {
        let ranked = items.enumerated().map { (offset: $0.offset, item: $0.element) }
        return ranked.sorted { left, right in
            switch comparison(left.item, right.item) {
            case .orderedAscending: true
            case .orderedDescending: false
            case .orderedSame: left.offset < right.offset
            }
        }.map(\.item)
    }

    private func comparison(_ left: LibraryItem, _ right: LibraryItem) -> ComparisonResult {
        switch self {
        case .recent: descending(left.addedAt ?? 0, right.addedAt ?? 0)
        case .title: left.sortTitle.localizedStandardCompare(right.sortTitle)
        // A title without a year goes last.
        case .year: descending(left.year ?? Int.min, right.year ?? Int.min)
        case .size: descending(left.sizeBytes, right.sizeBytes)
        }
    }

    private func descending<T: Comparable>(_ left: T, _ right: T) -> ComparisonResult {
        left == right ? .orderedSame : (left > right ? .orderedAscending : .orderedDescending)
    }
}

/// How the Library shows its titles, kept on the iPhone: a grid of posters, or a card per title.
enum LibraryLayout: String, CaseIterable, Identifiable {
    case posters, list
    static let storageKey = "libraryLayout"
    var id: Self { self }
    var label: String { self == .posters ? "Posters" : "List" }
    var systemImage: String { self == .posters ? "square.grid.3x2" : "list.bullet.rectangle" }
}

extension LibraryItem {
    /// Leading articles a title sorts without, in English and French: "The Bear" sorts as "Bear".
    private static let articles = ["the ", "a ", "an ", "le ", "la ", "les ", "l'", "l’", "un ", "une "]

    /// The title as the A to Z order reads it.
    var sortTitle: String {
        let lowered = title.lowercased()
        guard let article = Self.articles.first(where: { lowered.hasPrefix($0) && lowered.count > $0.count }) else {
            return title
        }
        return String(title.dropFirst(article.count))
    }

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
    var runtimeLabel: String? {
        guard let minutes = runtimeMinutes, minutes > 0 else { return nil }
        return minutes < 60 ? "\(minutes)m" : "\(minutes / 60)h \(String(format: "%02d", minutes % 60))m"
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

/// Languages as people read them: "French, English" for `["fr", "en"]`.
enum Languages {
    static func names(_ codes: [String], locale: Locale = .current) -> String? {
        guard !codes.isEmpty else { return nil }
        return codes.map { code in
            guard let name = locale.localizedString(forLanguageCode: code), name.lowercased() != code else {
                return code.uppercased()
            }
            return name.prefix(1).uppercased() + name.dropFirst()
        }.joined(separator: ", ")
    }
}
