import SwiftUI

/// A poster loaded from its public URL; the title on a plain tile until (or unless) it loads.
struct Poster: View {
    let url: URL?
    let title: String
    var cornerRadius: CGFloat = 12
    /// Its width over its height: a poster's, or a wide picture's.
    var ratio: CGFloat = 2.0 / 3.0

    var body: some View {
        Color.clear
            .aspectRatio(ratio, contentMode: .fit)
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

/// Up to three posters, the first in front, the others tilted behind it.
struct PosterFan: View {
    struct Card: Identifiable {
        let id: String
        let title: String
        let posterUrl: String?
    }

    let cards: [Card]
    /// The front poster's width, and how far the others show on its sides.
    var width: CGFloat = 48
    var spread: CGFloat = 22

    private struct Layer: Identifiable {
        let card: Card
        let angle: Double
        let offset: CGFloat
        var id: String { card.id }
    }

    /// Back to front: the first card is drawn last, so it sits in front.
    private var layers: [Layer] {
        let placements: [(angle: Double, offset: CGFloat)] = [(0, 0), (8, spread), (-8, -spread)]
        return zip(cards, placements).map { Layer(card: $0.0, angle: $0.1.angle, offset: $0.1.offset) }.reversed()
    }

    var body: some View {
        ZStack {
            ForEach(layers) { layer in
                // Only the front poster falls back to its title: behind, it would peek out cut.
                Poster(url: PosterSize.small.url(layer.card.posterUrl), title: layer.angle == 0 ? layer.card.title : "", cornerRadius: 8)
                    .frame(width: width)
                    .shadow(color: Palette.shadow.opacity(0.45), radius: 6, y: 3)
                    .rotationEffect(.degrees(layer.angle))
                    .offset(x: layer.offset, y: layer.angle == 0 ? 0 : 4)
            }
        }
        // The poster, and what the tilted ones stand out by.
        .frame(height: width * 1.5 + 4)
    }
}
