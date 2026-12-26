import SwiftUI

/// One step of a flow: its name and symbol, the event that starts it, what it shows, its buttons.
struct StepEditorView: View {
    @Binding var step: FlowStep
    let subject: Components.Schemas.FlowSubject
    let catalog: FlowCatalog
    let position: Int
    let count: Int
    let move: (Int) -> Void
    let delete: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                GroupedSection {
                    TextField("Name", text: Binding(get: { step.label }, set: { step.label = String($0.prefix(FlowEditing.maxLabel)) }))
                        .font(QuaiFont.body)
                        .padding(.horizontal, 14)
                        .rowHeight(48)
                    Picker(selection: $step.on) {
                        ForEach(catalog.stepEvents(subject), id: \._type) { event in
                            Text(FlowEditing.eventName(event.label)).tag(event._type)
                        }
                    } label: {
                        Text("Starts on").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    }
                    .tint(Palette.secondaryText)
                    .padding(.horizontal, 14)
                    .rowHeight(48)
                }
                GroupedSection(header: String(localized: "Symbol")) {
                    SymbolGrid(selection: $step.icon, colour: Palette.accent)
                }
                shows
                buttons
                GroupedSection {
                    orderRow(String(localized: "Move up"), systemImage: "arrow.up", enabled: position > 0) { move(-1) }
                    orderRow(String(localized: "Move down"), systemImage: "arrow.down", enabled: position < count - 1) { move(1) }
                    orderRow(String(localized: "Delete this step"), systemImage: "trash", enabled: count > 1, colour: Palette.alert) {
                        delete()
                        dismiss()
                    }
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 8)
        }
        .background(Palette.background.ignoresSafeArea())
        .navigationTitle(step.label.isEmpty ? String(localized: "Step") : step.label)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
    }

    @ViewBuilder private var shows: some View {
        let offered = StepShowing.offered(for: subject)
        if !offered.isEmpty {
            GroupedSection(header: String(localized: "Shows")) {
                ForEach(offered, id: \.self) { showing in
                    Toggle(isOn: Binding(get: { showing.isOn(in: step.show) }, set: { step.show = showing.setting($0, in: step.show) })) {
                        Text(showing.label).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    }
                    .tint(.quaiAccent)
                    .padding(.horizontal, 14)
                    .rowHeight(48)
                }
            }
        }
    }

    @ViewBuilder private var buttons: some View {
        let offered = catalog.stepActions(subject)
        if !offered.isEmpty {
            GroupedSection(header: String(localized: "Buttons"), footer: String(localized: "On the Live Activity, while this step shows.")) {
                ForEach(offered, id: \._type) { action in
                    Toggle(isOn: Binding(
                        get: { step.actions?.contains(action._type) ?? false },
                        set: { on in
                            let kept = (step.actions ?? []).filter { $0 != action._type }
                            let next = on ? kept + [action._type] : kept
                            step.actions = next.isEmpty ? nil : next
                        }
                    )) {
                        Text(action.label).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    }
                    .tint(.quaiAccent)
                    .padding(.horizontal, 14)
                    .rowHeight(48)
                }
            }
        }
    }

    private func orderRow(_ title: String, systemImage: String, enabled: Bool, colour: Color = Palette.accent, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ListRow(title: title, systemImage: systemImage, iconColor: colour)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
    }
}
