import SwiftUI

extension Components.Schemas.AlertSettings {
    /// Quai's defaults, as Quai Home has them: an iPhone that saved none gets these from the server.
    static let standard = Self(
        serviceDown: .init(enabled: true, afterMinutes: 5),
        diskLow: .init(enabled: true, belowPercent: 10),
        arrHealth: .init(enabled: true, level: .error),
        plannedDeletion: .init(enabled: true)
    )

    func isOn(_ kind: AlertKind) -> Bool {
        switch kind {
        case .serviceDown: serviceDown.enabled
        case .diskLow: diskLow.enabled
        case .arrHealth: arrHealth.enabled
        case .plannedDeletion: plannedDeletion.enabled
        }
    }

    /// Turned on or off; its threshold stays as it was.
    func turning(_ kind: AlertKind, on: Bool) -> Self {
        var next = self
        switch kind {
        case .serviceDown: next.serviceDown.enabled = on
        case .diskLow: next.diskLow.enabled = on
        case .arrHealth: next.arrHealth.enabled = on
        case .plannedDeletion: next.plannedDeletion.enabled = on
        }
        return next
    }

    /// The *arr problems this iPhone hears of: warnings too, or errors only.
    var hearsWarnings: Bool {
        get { arrHealth.level == .warning }
        set { arrHealth.level = newValue ? .warning : .error }
    }
}

/// Settings → Alerts: this iPhone's alerts, each kind on or off with its threshold under it. Quai
/// Home watches once and decides for each iPhone with these.
struct AlertSettingsRows: View {
    let rows: [(kind: AlertKind, services: [String])]
    @Binding var settings: Components.Schemas.AlertSettings

    var body: some View {
        ForEach(rows, id: \.kind) { row in
            VStack(alignment: .leading, spacing: 0) {
                Toggle(isOn: Binding(get: { settings.isOn(row.kind) }, set: { on in settings = settings.turning(row.kind, on: on) })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.kind.label)
                            .font(QuaiFont.body)
                            .foregroundStyle(Palette.primaryText)
                        ServiceLine(services: row.services)
                    }
                }
                .tint(.quaiAccent)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .frame(minHeight: 62)
                if settings.isOn(row.kind) {
                    threshold(row.kind)
                        .padding(.horizontal, 14)
                        .padding(.bottom, 12)
                }
            }
        }
    }

    @ViewBuilder
    private func threshold(_ kind: AlertKind) -> some View {
        switch kind {
        case .serviceDown:
            Stepper(value: $settings.serviceDown.afterMinutes, in: 1...240) {
                Text("After \(settings.serviceDown.afterMinutes) min without an answer")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
            }
        case .diskLow:
            Stepper(value: $settings.diskLow.belowPercent, in: 1...50) {
                Text("Under \(settings.diskLow.belowPercent) % free")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
            }
        case .arrHealth:
            Picker("Report", selection: $settings.hearsWarnings) {
                Text("Errors only").tag(false)
                Text("Warnings too").tag(true)
            }
            .pickerStyle(.segmented)
        case .plannedDeletion:
            EmptyView()
        }
    }
}
