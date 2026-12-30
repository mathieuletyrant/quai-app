import SwiftUI

/// A round glass button: a sheet's close.
struct GlassIconButton: View {
    var systemImage: String
    var label: String
    var opening = false
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if opening {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: systemImage)
                }
            }
            .font(.system(size: 18, weight: .semibold))
            .foregroundStyle(Palette.primaryText)
            .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: Circle())
        .accessibilityLabel(label)
        .disabled(opening)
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

/// A title's tick in a list where several are picked.
struct TickCircle: View {
    let on: Bool

    var body: some View {
        Image(systemName: on ? "checkmark.circle.fill" : "circle")
            .font(.system(size: 24))
            .foregroundStyle(on ? Palette.accent : Palette.tertiaryText)
            .accessibilityHidden(true)
    }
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

/// The filters on, side by side, scrolling sideways when they don't fit.
struct FilterChips<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) { content }
        }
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

/// The search at the foot of a screen, over what it lists: the Library's titles, Transfers' torrents.
struct SearchField: View {
    let prompt: LocalizedStringKey
    @Binding var text: String
    var focused: FocusState<Bool>.Binding

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Palette.secondaryText)
            TextField(prompt, text: $text)
                .focused(focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .foregroundStyle(Palette.primaryText)
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Palette.tertiaryText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, -12)
                .accessibilityLabel("Clear the search")
            }
        }
        .font(QuaiFont.body)
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
        // The whole capsule takes the touch: through the glass alone, a tap beside the icons reached the
        // poster under the field and opened it.
        .contentShape(Capsule())
        .glassEffect(.regular.interactive(), in: Capsule())
    }
}

/// The letters down the screen's edge, when the titles are A to Z: a tap or a slide jumps to them.
struct LetterIndex: View {
    let letters: [String]
    let jump: (String) -> Void
    @State private var current: String?

    private let letterHeight: CGFloat = 16

    var body: some View {
        VStack(spacing: 0) {
            ForEach(letters, id: \.self) { letter in
                Text(letter)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Palette.accent)
                    .frame(width: 16, height: letterHeight)
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { drag in
                    let index = Int((drag.location.y - 6) / letterHeight)
                    guard letters.indices.contains(index), letters[index] != current else { return }
                    current = letters[index]
                    jump(letters[index])
                }
                .onEnded { _ in current = nil }
        )
        .sensoryFeedback(.selection, trigger: current)
        .padding(.trailing, 2)
        .accessibilityElement()
        .accessibilityLabel("Index")
        .accessibilityAdjustableAction { direction in
            let at = current.flatMap(letters.firstIndex(of:)) ?? -1
            let next = direction == .increment ? at + 1 : at - 1
            guard letters.indices.contains(next) else { return }
            current = letters[next]
            jump(letters[next])
        }
    }
}
