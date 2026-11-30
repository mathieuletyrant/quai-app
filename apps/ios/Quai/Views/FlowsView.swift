import SwiftUI

/// Settings → Flows: the Live Activities this iPhone shows, each opening its own settings and its
/// editor; a new flow starts from the built-in one of its kind.
struct FlowsView: View {
    @Environment(Connection.self) private var connection
    /// The flows in full, for the bases a new flow starts from.
    @State private var all: [Flow] = []
    @State private var newFlow: Flow?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("The Live Activities this iPhone shows.")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 4)
                if let flows = connection.flows {
                    GroupedSection {
                        ForEach(flows, id: \.id) { flow in
                            NavigationLink {
                                FlowSettingsView(flow: flow)
                            } label: {
                                ListRow(
                                    title: flow.name,
                                    systemImage: flow.icon,
                                    iconColor: Color(hex: flow.color),
                                    value: SettingsView.state(of: flow, connection.flowPreference(flow.id)),
                                    chevron: true
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 8)
        }
        .background(Palette.background.ignoresSafeArea())
        .navigationTitle("Flows")
        .navigationBarTitleDisplayMode(.large)
        .toolbar(.visible, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    ForEach(FlowEditing.bases(in: all), id: \.id) { base in
                        Button(FlowEditing.subjectLabel(base.subject), systemImage: base.icon) {
                            newFlow = FlowEditing.newFlow(from: base, named: FlowEditing.newName(for: base.subject))
                        }
                    }
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("New flow")
                .disabled(all.isEmpty)
            }
        }
        .navigationDestination(item: $newFlow) { flow in
            FlowEditorView(start: .new(flow))
        }
        // Again on coming back from a flow, to say what it changed there.
        .onAppear {
            Task {
                await connection.loadPreferences()
                if let read = try? await connection.listAllFlows() { all = read }
            }
        }
    }
}
