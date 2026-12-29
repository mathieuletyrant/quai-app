import SwiftUI

/// The movies' genres, or the series' (GLOSSARY: Genre), of the home's Seerr, as a row of the Search tab.
struct SeerrGenreShelf: Identifiable, Equatable {
    /// What the iPhone's preferences keep it unchecked by, beside the Seerr lists' ids.
    let id: String
    let name: String
    let kind: TitleKind
    let genres: [SeerrGenre]

    /// What a genre's titles are asked by.
    func list(of genre: SeerrGenre) -> String { "\(kind.rawValue)Genre-\(genre.id)" }
}

extension SeerrGenres {
    /// The rows of genres the Search tab has, over everything else: the movies', then the series', each only
    /// while Seerr has it enabled.
    var shelves: [SeerrGenreShelf] {
        [
            SeerrGenreShelf(id: "movieGenres", name: String(localized: "Movie genres"), kind: .movie, genres: movie),
            SeerrGenreShelf(id: "seriesGenres", name: String(localized: "Series genres"), kind: .series, genres: series),
        ].filter { !$0.genres.isEmpty }
    }
}

/// How a genre is drawn, by TMDB's number for it: its name comes in Seerr's language. One TMDB adds has the last look.
struct SeerrGenreLook: Equatable {
    let systemImage: String
    let color: Color

    private init(_ systemImage: String, _ color: Color) {
        self.systemImage = systemImage
        self.color = color
    }

    static func of(_ genre: Int) -> SeerrGenreLook { looks[genre] ?? other }

    static let other = SeerrGenreLook("film", Palette.secondaryText)

    /// Every genre TMDB has, movies' and series': the two kinds' that mean the same are drawn the same.
    private static let looks: [Int: SeerrGenreLook] = {
        let action = SeerrGenreLook("bolt.fill", Palette.toFix)
        let family = SeerrGenreLook("figure.2.and.child.holdinghands", Palette.ok)
        let science = SeerrGenreLook("atom", Palette.releases)
        let war = SeerrGenreLook("shield.fill", Palette.storage)
        return [
            28: action, 10_759: action,
            12: SeerrGenreLook("mountain.2.fill", Palette.ok),
            16: SeerrGenreLook("paintbrush.pointed.fill", Palette.library),
            35: SeerrGenreLook("face.smiling", Palette.downloads),
            80: SeerrGenreLook("magnifyingglass", Palette.storage),
            99: SeerrGenreLook("video.fill", Palette.transfers),
            18: SeerrGenreLook("theatermasks.fill", Palette.playback),
            10_751: family,
            10_762: SeerrGenreLook("teddybear.fill", Palette.machine),
            14: SeerrGenreLook("wand.and.stars", Palette.requests),
            36: SeerrGenreLook("building.columns.fill", Palette.machine),
            27: SeerrGenreLook("moon.fill", Palette.alert),
            10_402: SeerrGenreLook("music.note", Palette.library),
            9648: SeerrGenreLook("questionmark.circle", Palette.requests),
            10_749: SeerrGenreLook("heart.fill", Palette.alert),
            878: science, 10_765: science,
            10_770: SeerrGenreLook("tv.fill", Palette.transfers),
            53: SeerrGenreLook("eye.fill", Palette.machine),
            10_752: war, 10_768: war,
            37: SeerrGenreLook("sun.dust.fill", Palette.downloads),
            10_763: SeerrGenreLook("newspaper.fill", Palette.releases),
            10_764: SeerrGenreLook("person.2.fill", Palette.toFix),
            10_766: SeerrGenreLook("bubbles.and.sparkles.fill", Palette.library),
            10_767: SeerrGenreLook("bubble.left.and.bubble.right.fill", Palette.ok),
        ]
    }()
}

/// The movies' genres or the series' on the Search tab, before a search: a genre opens its titles.
struct SeerrGenreRow: View {
    let shelf: SeerrGenreShelf

    var body: some View {
        SeerrShelf(name: shelf.name) {
            ForEach(shelf.genres, id: \.id) { genre in
                NavigationLink {
                    SeerrListView(id: shelf.list(of: genre), name: genre.name, firstPage: 1)
                } label: {
                    SeerrGenreChip(genre: genre)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

private struct SeerrGenreChip: View {
    let genre: SeerrGenre

    var body: some View {
        let look = SeerrGenreLook.of(genre.id)
        Label {
            Text(genre.name)
                .foregroundStyle(Palette.primaryText)
        } icon: {
            Image(systemName: look.systemImage)
                .foregroundStyle(look.color)
        }
        .font(.system(.subheadline, weight: .semibold))
        .lineLimit(1)
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
        .background(Palette.tile, in: Capsule())
        .contentShape(Capsule())
    }
}
