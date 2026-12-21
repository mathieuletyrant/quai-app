import SwiftUI

/// A block of content on a detail screen.
struct Card<Content: View>: View {
    var spacing: CGFloat = 14
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) { content }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }
}

/// A thin progress bar on the tile's track.
struct ProgressBar: View {
    var value: Double
    var color: Color
    var height: CGFloat = 6

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.barTrack)
                Capsule().fill(color).frame(width: geometry.size.width * min(max(value, 0), 1))
            }
        }
        .frame(height: height)
        .accessibilityElement()
        .accessibilityValue(Text(value, format: .percent.precision(.fractionLength(0))))
    }
}

/// A small rounded tag on a poster or a row.
struct Badge: View {
    var text: String
    var fill: Color
    var color: Color

    var body: some View {
        Text(text)
            .font(.system(size: 10, weight: .bold))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .foregroundStyle(color)
            .background(fill, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

/// What a screen shows when there is nothing yet, or an error.
struct MessageTile: View {
    var title: String
    var message: String
    var systemImage: String
    var color: Color = Palette.secondaryText

    var body: some View {
        Tile {
            TileLabel(title: title, systemImage: systemImage, color: color)
            Text(message)
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

extension MessageTile {
    /// What couldn't be read or done, and why: the same warning on every screen.
    static func failure(_ title: String, _ message: String) -> MessageTile {
        MessageTile(title: title, message: message, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
    }
}

extension View {
    /// What couldn't be done, and why, in an alert that OK closes; a nil `failure` keeps it hidden.
    func failureAlert(_ title: String, failure: Binding<String?>) -> some View {
        alert(title, isPresented: Binding(get: { failure.wrappedValue != nil }, set: { if !$0 { failure.wrappedValue = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure.wrappedValue ?? "")
        }
    }
}

/// A line among a screen's tiles saying what may be missing, and why: "Sonarr didn't answer…".
struct ScreenNote: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .font(QuaiFont.caption)
            .foregroundStyle(Palette.secondaryText)
            .padding(.horizontal, 4)
    }
}
