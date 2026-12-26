import SwiftUI

/// A movie or a series, whatever lists it.
protocol Kinded {
    var titleKind: Components.Schemas.TitleKind { get }
}

extension LibraryItem: Kinded { var titleKind: Components.Schemas.TitleKind { kind } }
extension SearchResult: Kinded { var titleKind: Components.Schemas.TitleKind { kind } }
extension Suggestion: Kinded { var titleKind: Components.Schemas.TitleKind { title.kind } }
extension FilmographyEntry: Kinded { var titleKind: Components.Schemas.TitleKind { title.kind } }

/// All titles, or the movies or the series only: the Library's, Search's, For you's and a
/// filmography's segmented control.
enum KindFilter: String, CaseIterable, Identifiable {
    case all = "All", movies = "Movies", series = "Series"
    var id: Self { self }

    /// What its segment says: the raw value stays the English name.
    var label: String {
        switch self {
        case .all: String(localized: "All")
        case .movies: String(localized: "Movies")
        case .series: String(localized: "Series.plural", defaultValue: "Series")
        }
    }

    func includes(_ title: some Kinded) -> Bool {
        switch self {
        case .all: true
        case .movies: title.titleKind == .movie
        case .series: title.titleKind == .series
        }
    }

    func apply<Title: Kinded>(_ titles: [Title]) -> [Title] {
        self == .all ? titles : titles.filter { includes($0) }
    }

    /// Worth a choice only when the titles are of both kinds.
    static func offered(for titles: [some Kinded]) -> Bool {
        Set(titles.map(\.titleKind)).count > 1
    }
}

/// The segmented All, Movies, Series.
struct KindPicker: View {
    @Binding var selection: KindFilter

    var body: some View {
        SegmentedPicker(title: String(localized: "Show"), selection: $selection, options: KindFilter.allCases, label: \.label)
    }
}
