import SwiftUI

/// Settings → Flows: the Live Activities this iPhone shows, each opening its own settings.
struct FlowsView: View {
    @Environment(Connection.self) private var connection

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
        // Again on coming back from a flow, to say what it changed there.
        .onAppear { Task { await connection.loadPreferences() } }
    }
}
