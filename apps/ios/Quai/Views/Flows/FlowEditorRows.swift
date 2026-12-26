import SwiftUI

/// The colors a flow can take, side by side; the chosen one ringed.
struct ColourRow: View {
    @Binding var selection: String

    var body: some View {
        HStack(spacing: 12) {
            ForEach(FlowEditing.palette, id: \.self) { hex in
                Button { selection = hex } label: {
                    Circle()
                        .fill(Palette.flow(hex))
                        .frame(width: 30, height: 30)
                        .overlay(Circle().strokeBorder(Palette.primaryText, lineWidth: selection.caseInsensitiveCompare(hex) == .orderedSame ? 2.5 : 0))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(hex)
                .accessibilityAddTraits(selection.caseInsensitiveCompare(hex) == .orderedSame ? .isSelected : [])
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Flow → Symbol: the SF Symbols a flow can use, one per row, the chosen one ticked.
struct SymbolListView: View {
    @Binding var selection: String
    let colour: Color
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            GroupedSection {
                ForEach(FlowEditing.icons, id: \.self) { name in
                    Button {
                        selection = name
                        dismiss()
                    } label: {
                        ListRow(title: name, systemImage: name, iconColor: colour) {
                            if selection == name { Image(systemName: "checkmark").foregroundStyle(Palette.accent) }
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selection == name ? .isSelected : [])
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 8)
        }
        .background(Palette.background.ignoresSafeArea())
        .navigationTitle("Symbol")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
    }
}

/// The flow's Live Activity as the Lock Screen shows it, following its color, symbol and steps as
/// they're edited: its name, a step under way, the steps' row.
struct FlowPreview: View {
    let flow: Flow

    private var tint: Color { Palette.flow(flow.color) }
    private var current: Int { FlowEditing.previewStep(of: flow) }
    private var showsSteps: Bool {
        flow.steps.count > 1 && !flow.steps.contains { !($0.actions ?? []).isEmpty }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Palette.symbolSquare)
                    .overlay {
                        Image(systemName: flow.steps[current].icon)
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(tint)
                            .onSymbolSquare()
                    }
                    .frame(width: 40, height: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(flow.name.isEmpty ? String(localized: "Name") : flow.name).font(.headline).lineLimit(1)
                    Text(flow.steps[current].label).font(.subheadline).foregroundStyle(Palette.activityInk.opacity(0.65)).lineLimit(1)
                }
                Spacer(minLength: 8)
                Image(systemName: flow.icon).font(.title2.weight(.bold)).foregroundStyle(tint)
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(Palette.activityInk.opacity(0.15))
                    Capsule().fill(tint).frame(width: proxy.size.width * 0.6)
                }
            }
            .frame(height: 6)
            if showsSteps {
                HStack(spacing: 6) {
                    ForEach(Array(flow.steps.enumerated()), id: \.offset) { index, step in
                        VStack(alignment: .leading, spacing: 4) {
                            Capsule().fill(index <= current ? tint : Palette.activityInk.opacity(0.15)).frame(height: 3)
                            Text(step.label)
                                .font(.caption2.weight(index == current ? .semibold : .regular))
                                .foregroundStyle(Palette.activityInk.opacity(index == current ? 0.95 : 0.5))
                                .lineLimit(1)
                        }
                    }
                }
            }
        }
        .foregroundStyle(Palette.activityInk)
        .padding(16)
        .background(Palette.activityBackground, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Preview of the Live Activity")
    }
}

/// The SF Symbols a step can use; the chosen one on a tinted tile.
struct SymbolGrid: View {
    @Binding var selection: String
    let colour: Color

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 6), spacing: 8) {
            ForEach(FlowEditing.icons, id: \.self) { name in
                Button { selection = name } label: {
                    Image(systemName: name)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(selection == name ? colour : Palette.secondaryText)
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .background(selection == name ? colour.opacity(0.18) : Palette.raised, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(name)
                .accessibilityAddTraits(selection == name ? .isSelected : [])
            }
        }
        .padding(14)
    }
}

/// A length in minutes, moved by steps.
struct MinutesRow: View {
    let title: String
    @Binding var minutes: Int
    let range: ClosedRange<Int>
    let step: Int

    var body: some View {
        Stepper(value: $minutes, in: range, step: step) {
            HStack {
                Text(title).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                Spacer()
                Text(FlowEditing.minutes(minutes)).font(QuaiFont.subheadline.monospacedDigit()).foregroundStyle(Palette.secondaryText)
            }
        }
        .padding(.horizontal, 14)
        .rowHeight(48)
    }
}

/// A length in minutes that can be Never: a switch, then the length while it's on.
struct OptionalMinutesRow: View {
    let title: String
    @Binding var minutes: Int?
    let defaultMinutes: Int

    var body: some View {
        VStack(spacing: 0) {
            Toggle(isOn: Binding(get: { minutes != nil }, set: { minutes = $0 ? defaultMinutes : nil })) {
                Text(title).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
            }
            .tint(.quaiAccent)
            .frame(minHeight: 48)
            if let current = minutes {
                Stepper(value: Binding(get: { current }, set: { minutes = $0 }), in: 5...1440, step: current < 60 ? 5 : 30) {
                    HStack {
                        Text("After").font(QuaiFont.body).foregroundStyle(Palette.secondaryText)
                        Spacer()
                        Text(FlowEditing.minutes(current)).font(QuaiFont.subheadline.monospacedDigit()).foregroundStyle(Palette.secondaryText)
                    }
                }
                .frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 14)
    }
}
