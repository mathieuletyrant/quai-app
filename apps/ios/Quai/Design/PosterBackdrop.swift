import SwiftUI

/// A title's page takes the colors of its poster: blurred and faint behind the top of the page,
/// gone before its middle. With Reduce Transparency, or while there is no poster, the plain background.
private struct PosterBackdrop: View {
    let url: URL?
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorScheme) private var colorScheme

    /// Fainter in light: a dark poster would grey the page under its secondary text.
    private var strength: Double { colorScheme == .dark ? 0.32 : 0.14 }

    var body: some View {
        Palette.background
            .overlay(alignment: .top) {
                if !reduceTransparency {
                    RemoteImage(url: url) { phase in
                        if case let .loaded(image) = phase {
                            image.resizable().scaledToFill()
                        } else {
                            Color.clear
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 380)
                    .blur(radius: 50, opaque: true)
                    .clipped()
                    .opacity(strength)
                    // A mask reads the opacity alone: any opaque color fades the same.
                    .mask(LinearGradient(colors: [Palette.background, .clear], startPoint: .top, endPoint: .bottom))
                }
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }
}

extension View {
    /// The background of a title's page, from its poster.
    func posterBackdrop(_ url: URL?) -> some View { background(PosterBackdrop(url: url)) }
}
