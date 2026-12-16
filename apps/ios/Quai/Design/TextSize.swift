import SwiftUI

extension View {
    /// A font between two of iOS's text styles, following the iPhone's text size like they do.
    func scaledFont(_ size: CGFloat, weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .subheadline) -> some View {
        modifier(ScaledFont(weight: weight, size: ScaledMetric(wrappedValue: size, relativeTo: style)))
    }

    /// The largest text the app lays out: past it, words no longer fit a row's width. On the whole app.
    func largestTextSize() -> some View { dynamicTypeSize(...DynamicTypeSize.accessibility2) }

    /// The largest text where the room is fixed (a square tile, under a poster, the live bar, a
    /// day's column): what is cut there is whole on the page it opens.
    func largestTextSizeInFixedRoom() -> some View { dynamicTypeSize(...DynamicTypeSize.xxLarge) }

    /// One line, two at the accessibility text sizes, where a title would lose half of itself.
    func oneLineUnlessLarge() -> some View { modifier(OneLineUnlessLarge()) }

    /// A list's row: at least this tall, with room over and under the text once it grows past that.
    func rowHeight(_ height: CGFloat) -> some View { modifier(RowHeight(height: height)) }
}

private struct OneLineUnlessLarge: ViewModifier {
    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View { content.lineLimit(textSize.isAccessibilitySize ? 2 : 1) }
}

private struct RowHeight: ViewModifier {
    let height: CGFloat
    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View {
        content
            .padding(.vertical, textSize.isAccessibilitySize ? 10 : 0)
            .frame(minHeight: height)
    }
}

/// Buttons side by side, one under the other at the accessibility text sizes.
struct ButtonRow<Content: View>: View {
    @ViewBuilder var content: Content
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        layout { content }
    }
}

private struct ScaledFont: ViewModifier {
    let weight: Font.Weight
    @ScaledMetric var size: CGFloat

    init(weight: Font.Weight, size: ScaledMetric<CGFloat>) {
        self.weight = weight
        _size = size
    }

    func body(content: Content) -> some View { content.font(.system(size: size, weight: weight)) }
}

/// A title and its value at the end of the line; at the accessibility text sizes, the value under
/// the title when both don't fit on it.
struct TitleAndValue<Title: View, Value: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder var title: Title
    @ViewBuilder var value: Value
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        if textSize.isAccessibilitySize {
            ViewThatFits(in: .horizontal) {
                line
                VStack(alignment: .leading, spacing: 2) {
                    title
                    value
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            line
        }
    }

    private var line: some View {
        HStack(spacing: spacing) {
            title
            Spacer(minLength: 8)
            value
        }
    }
}
