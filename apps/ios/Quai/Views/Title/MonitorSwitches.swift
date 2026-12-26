import SwiftUI

/// A season's or an episode's Monitor switch, Sonarr's bookmark: filled when Sonarr monitors it.
struct MonitorBookmark: View {
    let monitoring: SeasonsMonitoring
    let id: String
    /// As Sonarr says.
    let monitored: Bool
    /// For VoiceOver, what a tap does, from whether it is on.
    let label: (Bool) -> String
    let identifier: String

    var body: some View {
        let isOn = monitoring.isOn(id, monitored)
        Button { monitoring.set(id, !isOn) } label: {
            Image(systemName: isOn ? "bookmark.fill" : "bookmark")
                .foregroundStyle(isOn ? Palette.accent : Palette.tertiaryText)
                .frame(width: 32, height: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!monitoring.canTurn(id))
        .accessibilityLabel(label(isOn))
        .accessibilityIdentifier(identifier)
    }
}

/// The Monitor switches of a series' seasons and episodes: Sonarr downloads nothing of a series it doesn't
/// monitor, so they wait for the series' own.
struct SeasonsMonitoring {
    /// Whether Sonarr monitors the series.
    let series: Bool
    /// What each switch is being turned to, by its id.
    let switching: [String: Bool]
    let set: (_ id: String, _ monitored: Bool) -> Void

    /// Where the switch of this id stands: as it is being turned, else as Sonarr says.
    func isOn(_ id: String, _ monitored: Bool) -> Bool { switching[id] ?? monitored }
    func canTurn(_ id: String) -> Bool { series && switching[id] == nil }
}

/// A Monitor switch of the Title page: "Monitor", and under it what Radarr or Sonarr does as it stands. A series'
/// Next seasons switch is one too, under its own name and line.
struct MonitorToggle: View {
    var title = String(localized: "Monitor")
    /// Its own line, from whether it is on; nil for Monitor's.
    var line: ((Bool) -> String)?
    /// As Radarr or Sonarr says.
    let isOn: Bool
    /// What it is being turned to while the service is asked; nil otherwise.
    let turningTo: Bool?
    let serviceName: String
    let identifier: String
    let set: (Bool) -> Void

    var body: some View {
        let shown = turningTo ?? isOn
        ToggleRow(
            title: title, caption: line?(shown) ?? MonitorSwitch.line(on: shown, serviceName: serviceName),
            isOn: Binding(get: { shown }, set: { set($0) })
        )
        .disabled(turningTo != nil)
        .accessibilityIdentifier(identifier)
    }
}
