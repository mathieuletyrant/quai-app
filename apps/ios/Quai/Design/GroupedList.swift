import SwiftUI

/// The header over a group of rows: "ON THIS IPHONE".
struct SectionHeader: View {
    var title: String

    var body: some View {
        Text(title.uppercased())
            .font(QuaiFont.eyebrow)
            .foregroundStyle(Palette.secondaryText)
            .padding(.leading, 16)
            .padding(.bottom, 6)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Rows on one rounded tile, a hairline between each (the Settings screens).
struct GroupedSection<Content: View>: View {
    var header: String?
    var footer: String?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let header { SectionHeader(title: header) }
            VStack(spacing: 0) {
                Group(subviews: content) { rows in
                    ForEach(rows) { row in
                        if row.id != rows.first?.id {
                            Rectangle().fill(Palette.separator).frame(height: 1)
                        }
                        row
                    }
                }
            }
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            // A row's own background (a selected one) never leaves the card's corners.
            .clipShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            if let footer {
                Text(footer)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// A grouped section of a list that can be long (a disk's marks over a year): only the rows on screen are made.
struct LongGroupedSection<Item: Identifiable, Row: View, Last: View>: View {
    var header: String?
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row
    /// The last row, after the items' own; none by default.
    @ViewBuilder var last: Last

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let header { SectionHeader(title: header) }
            LazyVStack(spacing: 0) {
                ForEach(items) { item in
                    if item.id != items.first?.id { separator }
                    row(item)
                }
                Group(subviews: last) { rows in
                    if !rows.isEmpty { separator }
                    rows
                }
            }
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            .clipShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        }
    }

    private var separator: some View { Rectangle().fill(Palette.separator).frame(height: 1) }
}

extension LongGroupedSection where Last == EmptyView {
    init(header: String? = nil, items: [Item], @ViewBuilder row: @escaping (Item) -> Row) {
        self.init(header: header, items: items, row: row) { EmptyView() }
    }
}

/// One row of a grouped list: an optional tinted symbol, a title, a value on the right.
struct ListRow<Trailing: View>: View {
    var title: String
    var systemImage: String?
    var iconColor: Color = Palette.accent
    var chevron = false
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 12) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(iconColor)
                    .frame(width: 30, height: 30)
                    .background(iconColor.opacity(0.18), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            TitleAndValue {
                Text(title)
                    .font(QuaiFont.body)
                    .foregroundStyle(Palette.primaryText)
            } value: {
                trailing
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
            }
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.system(.footnote, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .padding(.horizontal, 14)
        .rowHeight(48)
        .contentShape(Rectangle())
    }
}

/// A row of a grouped section that turns something on or off: its title, and under it a caption when it has one.
struct ToggleRow: View {
    let title: String
    /// Under the title; an empty one keeps its room and shows nothing.
    var caption: String?
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                if let caption, !caption.isEmpty {
                    Text(caption).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                }
            }
        }
        .tint(.quaiAccent)
        .padding(.horizontal, 14)
        .rowHeight(caption == nil ? 48 : 56)
    }
}

extension ListRow where Trailing == Text {
    init(title: String, systemImage: String? = nil, iconColor: Color = Palette.accent, value: String, chevron: Bool = false) {
        self.init(title: title, systemImage: systemImage, iconColor: iconColor, chevron: chevron) { Text(value) }
    }
}

extension ListRow where Trailing == EmptyView {
    init(title: String, systemImage: String? = nil, iconColor: Color = Palette.accent, chevron: Bool = false) {
        self.init(title: title, systemImage: systemImage, iconColor: iconColor, chevron: chevron) { EmptyView() }
    }
}

/// A row whose value is picked from a menu: Appearance, an add's profile and folder.
struct MenuPickerRow<Value: Hashable>: View {
    let title: String
    var systemImage: String?
    var iconColor: Color = Palette.accent
    @Binding var selection: Value
    let options: [Value]
    let label: (Value) -> String

    var body: some View {
        Menu {
            Picker(title, selection: $selection) {
                ForEach(options, id: \.self) { Text(label($0)).tag($0) }
            }
        } label: {
            ListRow(title: title, systemImage: systemImage, iconColor: iconColor) {
                HStack(spacing: 4) {
                    Text(label(selection))
                    Image(systemName: "chevron.up.chevron.down").font(.system(.caption2, weight: .semibold))
                }
            }
        }
        .buttonStyle(.plain)
    }
}

/// A row whose values are picked from a menu, several at once: a title's tags.
struct MenuMultiPickerRow<Value: Hashable>: View {
    let title: String
    @Binding var selection: [Value]
    let options: [Value]
    /// What the row says with none picked.
    var none = String(localized: "None")
    /// The menu stays open from one pick to the next: for picks that write nothing yet.
    var staysOpen = false
    let label: (Value) -> String

    /// Those picked, in the options' order.
    private var picked: [Value] { options.filter(selection.contains) }

    /// The selection with one option picked or no longer, in the options' order.
    nonisolated static func toggling(_ option: Value, in selection: [Value], of options: [Value]) -> [Value] {
        options.filter { $0 == option ? !selection.contains(option) : selection.contains($0) }
    }

    var body: some View {
        Menu {
            // Buttons, not toggles: a menu kept open stays so on every iOS only for a button.
            ForEach(options, id: \.self) { option in
                Button {
                    selection = Self.toggling(option, in: selection, of: options)
                } label: {
                    if selection.contains(option) {
                        Label(label(option), systemImage: "checkmark")
                    } else {
                        Text(label(option))
                    }
                }
            }
        } label: {
            ListRow(title: title, systemImage: nil) {
                HStack(spacing: 4) {
                    Text(picked.isEmpty ? none : picked.map(label).joined(separator: ", ")).lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down").font(.system(.caption2, weight: .semibold))
                }
            }
        }
        .menuActionDismissBehavior(staysOpen ? .disabled : .automatic)
        .buttonStyle(.plain)
    }
}

/// A labelled text field on Quai's dark surface.
struct FormField<Content: View>: View {
    let label: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(QuaiFont.eyebrow).foregroundStyle(Palette.secondaryText)
            content
                .font(QuaiFont.body)
                .foregroundStyle(Palette.primaryText)
                .padding(.horizontal, 14)
                .frame(minHeight: 50)
                .background(Palette.field, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.outline, lineWidth: 1))
        }
    }
}
