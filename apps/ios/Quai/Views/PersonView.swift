import SwiftUI

typealias Person = Components.Schemas.Person
typealias FilmographyEntry = Components.Schemas.FilmographyEntry

extension Person {
    /// "Directing · Born 14 May 1979 (47) · Rotterdam, Netherlands"; with a death day,
    /// "Acting · 1940 – 2010".
    func facts(now: Date = .now, locale: Locale = .current) -> String {
        var parts = [knownFor].compactMap(\.self)
        if let born, let bornYear = Self.year(born) {
            if let died, let diedYear = Self.year(died) {
                parts.append("\(bornYear) – \(diedYear)")
            } else if let day = Format.day(born, locale: locale) {
                let age = Self.age(born: born, now: now)
                parts.append("Born \(day)" + (age.map { " (\($0))" } ?? ""))
            }
        }
        if let birthplace { parts.append(birthplace) }
        return parts.joined(separator: " · ")
    }

    private static func year(_ day: String) -> Int? { Int(day.prefix(4)) }

    /// Whole years since that day, in UTC like the day itself.
    static func age(born: String, now: Date) -> Int? {
        let numbers = born.split(separator: "-").compactMap { Int($0) }
        guard numbers.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        guard let birth = calendar.date(from: DateComponents(year: numbers[0], month: numbers[1], day: numbers[2])) else { return nil }
        return calendar.dateComponents([.year], from: birth, to: now).year
    }
}

/// A person's filmography, all of it, or its movies or series only.
enum FilmographyFilter: String, CaseIterable, Identifiable {
    case all = "All"
    case movies = "Movies"
    case series = "Series"

    var id: Self { self }

    func apply(_ entries: [FilmographyEntry]) -> [FilmographyEntry] {
        switch self {
        case .all: entries
        case .movies: entries.filter { $0.title.kind == .movie }
        case .series: entries.filter { $0.title.kind == .series }
        }
    }

    /// The picker shows only when the filmography has both.
    static func offered(for entries: [FilmographyEntry]) -> Bool {
        entries.contains { $0.title.kind == .movie } && entries.contains { $0.title.kind == .series }
    }
}

/// A person's page, opened from a face on a title's page: who they are, and their filmography, a
/// poster each, that opens the title.
struct PersonView: View {
    @Environment(Connection.self) private var connection
    let id: Int
    let name: String
    let close: () -> Void
    @State private var person: Person?
    @State private var error: String?
    @State private var filter = FilmographyFilter.all
    @State private var biographyOpen = false

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .top), count: 3)

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if let error {
                    MessageTile(title: "Can't read this page", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                }
                if let person {
                    if let biography = person.biography {
                        Button { biographyOpen.toggle() } label: {
                            Text(biography)
                                .font(QuaiFont.subheadline)
                                .foregroundStyle(Palette.primaryText)
                                .lineLimit(biographyOpen ? nil : 4)
                                .multilineTextAlignment(.leading)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(16)
                                .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint(biographyOpen ? "Shows less" : "Shows all of it")
                    }
                    filmography(person.filmography)
                } else if error == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 24)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.bottom, Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .pushedInTitleSheet(close)
        .task(id: id) {
            do {
                person = try await connection.person(id)
                error = nil
            } catch where error.isCancellation {
                return
            } catch {
                self.error = error.quaiMessage
            }
        }
    }

    private var header: some View {
        VStack(spacing: 8) {
            Avatar(
                url: person?.photoUrl.flatMap(URL.init(string:)),
                initials: Credit(personId: id, name: name).initials,
                size: 120
            )
            Text(person?.name ?? name)
                .font(QuaiFont.title)
                .tracking(-0.3)
                .foregroundStyle(Palette.primaryText)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            if let facts = person?.facts(), !facts.isEmpty {
                Text(facts)
                    .font(.system(size: 14))
                    .foregroundStyle(Palette.secondaryText)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private func filmography(_ entries: [FilmographyEntry]) -> some View {
        if !entries.isEmpty {
            let shown = filter.apply(entries)
            HStack(alignment: .firstTextBaseline) {
                DetailHeading(title: "Filmography")
                Text(shown.count == 1 ? "1 title" : "\(shown.count) titles")
                    .font(QuaiFont.eyebrow)
                    .foregroundStyle(Palette.accent)
            }
            if FilmographyFilter.offered(for: entries) {
                Picker("Show", selection: $filter) {
                    ForEach(FilmographyFilter.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
            }
            LazyVGrid(columns: columns, spacing: 14) {
                ForEach(shown, id: \.title.id) { entry in
                    NavigationLink(value: DiscoverPage.title(entry.title)) {
                        TitleCard(title: entry.title, role: entry.role)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}
