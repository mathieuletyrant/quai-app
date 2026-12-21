import SwiftUI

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

/// A poster loaded from its public URL; the title on a plain tile until (or unless) it loads.
struct Poster: View {
    let url: URL?
    let title: String
    var cornerRadius: CGFloat = 12

    var body: some View {
        Color.clear
            .aspectRatio(2.0 / 3.0, contentMode: .fit)
            .background(Palette.poster)
            .overlay {
                RemoteImage(url: url) { phase in
                    if case let .loaded(image) = phase {
                        image.resizable().scaledToFill()
                    } else {
                        Text(title)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Palette.tertiaryText)
                            .multilineTextAlignment(.center)
                            .padding(8)
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// A symbol on a black rounded square: a card's kind when it has no poster.
struct SymbolSquare: View {
    let systemImage: String
    let color: Color
    var size: CGFloat = 34

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: size * 0.47, weight: .semibold))
            .foregroundStyle(color)
            .onSymbolSquare()
            .frame(width: size, height: size)
            .background(Palette.symbolSquare, in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// A small 2:3 poster, with a symbol badge on its corner. A shimmering block while it loads;
/// `fallback` when it fails or there is no poster.
struct PosterThumbnail<Fallback: View>: View {
    let url: URL?
    var width: CGFloat = 52
    var cornerRadius: CGFloat = 10
    var badge: (systemImage: String, color: Color)?
    @ViewBuilder var fallback: Fallback

    var body: some View {
        RemoteImage(url: url) { phase in
            if case let .loaded(image) = phase {
                image
                    .resizable()
                    .scaledToFill()
                    .frame(width: width, height: width * 1.5)
                    .background(Palette.poster)
                    .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                    .overlay(alignment: .bottomTrailing) {
                        if let badge {
                            Image(systemName: badge.systemImage)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(badge.color)
                                .onSymbolSquare()
                                .frame(width: 22, height: 22)
                                .background(Palette.symbolSquare, in: Circle())
                                .overlay(Circle().strokeBorder(Palette.tile, lineWidth: 2))
                                .offset(x: 5, y: 5)
                        }
                    }
            } else if case .loading = phase {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(Palette.raised)
                    .frame(width: width, height: width * 1.5)
                    .shimmering()
            } else {
                fallback
            }
        }
        .accessibilityHidden(true)
    }
}
