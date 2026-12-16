import SwiftUI

/// The Theme screen, from Settings (GLOSSARY: Theme, Custom color): the themes as small Homes, the
/// one chosen applied at once, and an accent of one's own.
struct ThemeView: View {
    private var choice: ThemeChoice { CurrentTheme.shared.choice }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 3)

    /// The accent picked, or the theme's while there is none.
    private var customColor: Binding<Color> {
        Binding {
            choice.picked ?? Palette.accent
        } set: { picked in
            CurrentTheme.shared.choice.customColor = UIColor(picked).hex
        }
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "Theme", subtitle: "On this iPhone, light and dark")
        } content: {
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(Theme.allCases) { theme in
                    let selected = theme == choice.theme
                    Button {
                        withAnimation(.smooth(duration: 0.3)) { CurrentTheme.shared.choice.theme = theme }
                    } label: {
                        ThemePreview(choice: ThemeChoice(theme: theme, customColor: choice.customColor), selected: selected)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(theme.label)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier("theme-\(theme.rawValue)")
                }
            }
            .padding(.bottom, 12)
            GroupedSection(footer: "Any theme takes it. Quai lightens or darkens it where it wouldn't read. What's to fix, alerts and services keep their colors.") {
                ColorPicker(selection: customColor, supportsOpacity: false) {
                    Text("Custom color").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                if choice.customColor != nil {
                    Button {
                        withAnimation(.smooth(duration: 0.3)) { CurrentTheme.shared.choice.customColor = nil }
                    } label: {
                        Text("Use the theme's color")
                            .font(QuaiFont.body)
                            .foregroundStyle(Palette.accent)
                            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                            .padding(.horizontal, 14)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("theme-color")
                }
            }
        }
        .sensoryFeedback(.selection, trigger: choice.theme)
    }
}

/// A theme as a small Home: its background, two tiles and its accent, with its name under it.
private struct ThemePreview: View {
    let choice: ThemeChoice
    let selected: Bool

    var body: some View {
        let colors = ThemeColors(choice)
        VStack(spacing: 8) {
            VStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 8, style: .continuous).fill(colors.tile).frame(height: 34)
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 8, style: .continuous).fill(colors.tile)
                    RoundedRectangle(cornerRadius: 8, style: .continuous).fill(colors.tile)
                }
                .frame(height: 34)
                Capsule().fill(colors.accent).frame(height: 14)
            }
            .padding(10)
            .background(colors.background, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(selected ? Palette.accent : Palette.outline, lineWidth: selected ? 3 : 1)
            }
            Text(choice.theme.label)
                .font(selected ? QuaiFont.eyebrow : QuaiFont.caption)
                .foregroundStyle(selected ? Palette.primaryText : Palette.secondaryText)
        }
        .contentShape(Rectangle())
    }
}

extension UIColor {
    /// "#RRGGBB", a color out of the screen's common range (the picker gives some) brought into it.
    var hex: String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        getRed(&red, green: &green, blue: &blue, alpha: nil)
        let channels = [red, green, blue].map { Int((min(max($0, 0), 1) * 255).rounded()) }
        return String(format: "#%02X%02X%02X", channels[0], channels[1], channels[2])
    }
}
