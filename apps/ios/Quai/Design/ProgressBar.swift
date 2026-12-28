import SwiftUI

/// A thin progress bar on the tile's track.
struct ProgressBar: View {
    var value: Double
    var color: Color
    var height: CGFloat = 6
    var track = Palette.barTrack
    /// How wide it is at 0: the Live Activity keeps a dot there.
    var least: CGFloat = 0

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(track)
                Capsule().fill(color).frame(width: max(least, geometry.size.width * min(max(value, 0), 1)))
            }
        }
        .frame(height: height)
        .accessibilityElement()
        .accessibilityValue(Text(value, format: .percent.precision(.fractionLength(0))))
    }
}
