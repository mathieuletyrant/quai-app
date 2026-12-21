import SwiftUI

/// A round glass button: a sheet's close.
struct GlassIconButton: View {
    var systemImage: String
    var label: String
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: Circle())
        .accessibilityLabel(label)
    }
}

/// A full-width capsule button: the accent one for the main action, raised for the others.
struct PillButtonStyle: ButtonStyle {
    var prominent = true
    /// What can't be undone: red.
    var destructive = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(.subheadline, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(ink)
            .background(fill, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1)
    }

    private var ink: Color { destructive ? Palette.inkOnDeep : prominent ? Palette.onAccent : Palette.primaryText }
    private var fill: Color { destructive ? Palette.alert : prominent ? Palette.accent : Palette.raised }
}

/// A filter that is on, "Drama ✕": a tap takes it off. A choice among a few is a `SegmentedPicker`.
struct FilterChip: View {
    let title: String
    let remove: () -> Void

    var body: some View {
        Button(action: remove) {
            Text("\(title)  ✕")
                .font(QuaiFont.eyebrow)
                .padding(.horizontal, 12)
                .frame(minHeight: 34)
                .foregroundStyle(Palette.accent)
                .overlay(Capsule().strokeBorder(Palette.accent, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove \(title)")
    }
}

/// Menus side by side on one glass capsule, each a symbol alone (`MenuIcon`): the Library's sort and
/// filter, For you's filters on its header. The same button wherever a list is sorted or filtered.
struct MenuCapsule<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        HStack(spacing: 0) { content }
            .glassEffect(.regular.interactive(), in: Capsule())
    }
}

/// A menu's button, a symbol alone: sort, filter. `label` says it to VoiceOver.
struct MenuIcon: View {
    let systemImage: String
    let label: String

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(Palette.primaryText)
            .frame(width: 48, height: 44)
            .contentShape(Rectangle())
            .accessibilityLabel(label)
    }
}

/// One choice among a few, shown the same on every screen: All, Movies, Series; a period; Now,
/// Later. A choice among many is a menu (`MenuPickerRow`); a filter on, a chip that takes it off.
struct SegmentedPicker<Value: Hashable>: View {
    let title: String
    @Binding var selection: Value
    let options: [Value]
    let label: (Value) -> String

    var body: some View {
        Picker(title, selection: $selection) {
            ForEach(options, id: \.self) { Text(label($0)).tag($0) }
        }
        .pickerStyle(.segmented)
    }
}
