import SwiftUI

/// Settings → Flows: this iPhone's own flows, the Live Activities it shows, each opening its
/// editor, swiped left to delete; a new flow starts from one of its kind, and a built-in flow
/// deleted comes back as Quai ships it. Another iPhone has its own.
struct FlowsView: View {
    @Environment(Connection.self) private var connection
    @State private var newFlow: Flow?
    @State private var status: String?

    private var all: [Flow] {
        connection.flows?.map(\.flow) ?? []
    }

    var body: some View {
        List {
            if let flows = connection.flows {
                if flows.isEmpty {
                    Text("No flow: this iPhone shows no Live Activity. Add one with +.")
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.secondaryText)
                        .listRowBackground(Color.clear)
                } else {
                    Section {
                        ForEach(flows, id: \.id) { flow in
                            NavigationLink {
                                FlowEditorView(start: .existing(flow.id))
                            } label: {
                                ListRow(
                                    title: flow.name,
                                    systemImage: flow.icon,
                                    iconColor: Palette.flow(flow.color),
                                    value: SettingsView.state(of: flow)
                                )
                            }
                            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 14))
                            .listRowBackground(Palette.tile)
                            .swipeActions(edge: .trailing) {
                                Button("Delete", systemImage: "trash", role: .destructive) { delete(flow.id) }
                            }
                        }
                    } header: {
                        Text("This iPhone")
                    } footer: {
                        Text("The Live Activities this iPhone shows. Swipe left to delete one; + brings a built-in flow back.")
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
            }
            if let status {
                Text(status)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.toFix)
                    .listRowBackground(Color.clear)
            }
        }
        .environment(\.defaultMinListRowHeight, 48)
        .scrollContentBackground(.hidden)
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
                    let deleted = FlowEditing.deletedBuiltIns(in: all)
                    if !deleted.isEmpty {
                        Section("As Quai ships it") {
                            ForEach(deleted, id: \.id) { builtIn in
                                Button(FlowEditing.subjectLabel(builtIn.subject), systemImage: "arrow.counterclockwise") {
                                    addBack(builtIn.id)
                                }
                            }
                        }
                    }
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("New flow")
                .disabled(connection.flows == nil)
            }
        }
        .navigationDestination(item: $newFlow) { flow in
            FlowEditorView(start: .new(flow))
        }
        // Again on coming back from a flow, to say what it changed there.
        .onAppear {
            Task { await connection.loadPreferences() }
        }
    }

    /// A flow this iPhone no longer wants: deleted, its running activities ended.
    private func delete(_ id: String) {
        Task {
            do {
                try await connection.removeFlow(id)
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }

    /// A built-in flow this iPhone deleted, back as Quai ships it; the list follows.
    private func addBack(_ id: String) {
        Task {
            do {
                _ = try await connection.resetFlow(id)
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }
}
