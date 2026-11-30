import SwiftUI

extension Components.Schemas.FlowPreference {
    static let standard = Self(enabled: true, hiddenSteps: [])

    /// Whether this iPhone follows a Jellyfin device: every one while it chose none.
    func follows(_ device: String) -> Bool {
        devices?.contains(device) ?? true
    }

    /// One device checked or unchecked among those offered. Back to every device once all are
    /// checked, so a device Jellyfin sees later is followed too.
    func following(_ device: String, _ followed: Bool, among offered: [String]) -> Self {
        var chosen = Set(offered.filter(follows))
        if followed { chosen.insert(device) } else { chosen.remove(device) }
        var next = self
        next.devices = chosen.isSuperset(of: offered) ? nil : offered.filter(chosen.contains)
        return next
    }

    /// The steps shown, the last one always: it ends the activity.
    func showing(_ step: String, _ shown: Bool, in flow: Components.Schemas.FlowSummary) -> Self {
        var hidden = Set(hiddenSteps)
        if shown { hidden.remove(step) } else { hidden.insert(step) }
        var next = self
        next.hiddenSteps = flow.steps.map(\.id).filter(hidden.contains)
        return next
    }
}

/// Settings → Flows → one flow: whether this iPhone shows its Live Activities, which steps and, for
/// a playback flow, which Jellyfin devices, saved for this iPhone only; then the flow itself, the
/// same for every iPhone, edited and tested from here (`FlowEditorView`).
struct FlowSettingsView: View {
    let flow: Components.Schemas.FlowSummary
    @Environment(Connection.self) private var connection
    /// Kept as loaded: saved again with this flow's, so this screen changes nothing else.
    @State private var preferences: Components.Schemas.DevicePreferences?
    @State private var status: String?

    private var preference: Components.Schemas.FlowPreference {
        preferences?.flows.additionalProperties[flow.id] ?? .standard
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if preferences == nil, status == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                } else {
                    GroupedSection(footer: toggleFooter) {
                        Toggle(isOn: Binding(get: { preference.enabled }, set: { value in update { $0.enabled = value } })) {
                            Text("Show on this iPhone").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                        }
                        .tint(.quaiAccent)
                        .disabled(!flow.enabled)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 48)
                    }
                    if flow.enabled, preference.enabled {
                        steps
                        if flow.subject == .playback { devices }
                    }
                }
                GroupedSection(header: "The flow", footer: "The same for every iPhone: its steps, colour, symbol and timings.") {
                    NavigationLink {
                        FlowEditorView(start: .existing(flow.id))
                    } label: {
                        ListRow(title: "Edit flow", systemImage: "slider.horizontal.3", iconColor: Color(hex: flow.color), chevron: true)
                    }
                    .buttonStyle(.plain)
                }
                if let status {
                    Text(status)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.toFix)
                        .padding(.horizontal, 8)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 8)
        }
        .background(Palette.background.ignoresSafeArea())
        .navigationTitle(flow.name)
        .navigationBarTitleDisplayMode(.large)
        .toolbar(.visible, for: .navigationBar)
        .task { await load() }
        .refreshable { await load() }
    }

    /// Only what can't be seen: off for everyone, or where downloads go quiet at night.
    private var toggleFooter: String? {
        if !flow.enabled { return "Off for every iPhone: turn it on in Edit flow." }
        return flow.subject == .media ? "Quiet at night: add Quai's filter to your Sleep Focus." : nil
    }

    private var steps: some View {
        GroupedSection(header: "Steps") {
            ForEach(Array(flow.steps.enumerated()), id: \.element.id) { index, step in
                if index == flow.steps.count - 1 {
                    ListRow(title: step.label, value: "Always")
                } else {
                    Toggle(isOn: Binding(
                        get: { !preference.hiddenSteps.contains(step.id) },
                        set: { shown in update { $0 = $0.showing(step.id, shown, in: flow) } }
                    )) {
                        Text(step.label).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    }
                    .tint(.quaiAccent)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 48)
                }
            }
        }
    }

    @ViewBuilder private var devices: some View {
        let offered = flow.devices ?? []
        let names = offered.map(\.name)
        if flow.devices == nil {
            GroupedSection(header: "Jellyfin devices", footer: "Jellyfin unavailable.") {
                ListRow(title: "Followed", value: preference.devices.map { "\($0.count) chosen" } ?? "Every device")
            }
        } else if offered.isEmpty {
            GroupedSection(header: "Jellyfin devices", footer: "No device yet.") {
                ListRow(title: "Followed", value: preference.devices.map { "\($0.count) chosen" } ?? "Every device")
            }
        } else {
            GroupedSection(header: "Jellyfin devices") {
                ForEach(offered, id: \.name) { device in
                    Toggle(isOn: Binding(
                        get: { preference.follows(device.name) },
                        set: { followed in update { $0 = $0.following(device.name, followed, among: names) } }
                    )) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(device.name).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                            if let user = device.lastUser {
                                Text(user).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                            }
                        }
                    }
                    .tint(.quaiAccent)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                    .frame(minHeight: 48)
                }
            }
        }
    }

    private func load() async {
        do {
            preferences = try await connection.preferences()
            status = nil
        } catch {
            status = error.message(replacing: status)
        }
    }

    private func update(_ change: (inout Components.Schemas.FlowPreference) -> Void) {
        guard var saved = preferences else { return }
        var next = preference
        change(&next)
        saved.flows.additionalProperties[flow.id] = next
        preferences = saved
        let toSave = saved
        Task {
            do {
                try await connection.save(toSave)
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }
}
