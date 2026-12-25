import Foundation

/// TMDB lists the original poster (several MB): screens ask for one as wide as they show it.
/// Other hosts (TheTVDB) have one size: their URL is kept.
enum PosterSize: String {
    /// A row's thumbnail.
    case small = "w185"
    /// The Library grid (104 pt wide, 312 px at 3x).
    case grid = "w342"
    /// A title's page, whose poster is twice as wide on a wide screen.
    case page = "w500"

    func url(_ poster: String?) -> URL? {
        // Radarr's and Sonarr's come in full, Seerr's at the grid's width.
        poster.flatMap { URL(string: $0.replacing(/\/t\/p\/(original|w342)\//, with: "/t/p/\(rawValue)/")) }
    }
}
