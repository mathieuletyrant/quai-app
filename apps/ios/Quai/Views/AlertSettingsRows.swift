import SwiftUI

/// The home's settings of what Quai watches, the same for every iPhone (Settings → This home).
protocol HomeWatching {
    associatedtype Kind: Equatable
    /// Off, the kind is no alert (no fix) anywhere: no iPhone is notified of it.
    func isWatched(_ kind: Kind) -> Bool
}

extension Components.Schemas.FixSettings: HomeWatching {
    /// Quai's defaults: every kind on the To fix list.
    static let standard = Self(watched: FixKind.allCases)

    func isWatched(_ kind: FixKind) -> Bool { watched.contains(kind) }

    func watching(_ kind: FixKind, _ watched: Bool) -> Self {
        Self(watched: NotificationRows.choosing(kind, watched, in: self.watched))
    }
}

extension Components.Schemas.AlertSettings: HomeWatching {
    /// Quai's defaults, as Quai Home has them: a home that saved none has these.
    static let standard = Self(
        serviceDown: .init(enabled: true, afterMinutes: 5),
        diskLow: .init(enabled: true, belowPercent: 10),
        arrHealth: .init(enabled: true, level: .error)
    )

    /// Whether the home watches this kind: off, it is no alert anywhere.
    func isWatched(_ kind: AlertKind) -> Bool {
        switch kind {
        case .serviceDown: serviceDown.enabled
        case .diskLow: diskLow.enabled
        case .arrHealth: arrHealth.enabled
        }
    }

    /// Watched or not; its threshold stays as it was.
    func watching(_ kind: AlertKind, _ watched: Bool) -> Self {
        var next = self
        switch kind {
        case .serviceDown: next.serviceDown.enabled = watched
        case .diskLow: next.diskLow.enabled = watched
        case .arrHealth: next.arrHealth.enabled = watched
        }
        return next
    }

    /// The *arr problems that are alerts: warnings too, or errors only.
    var countsWarnings: Bool {
        get { arrHealth.level == .warning }
        set { arrHealth.level = newValue ? .warning : .error }
    }
}

/// Settings → Alerts → This home: for each kind, whether Quai watches it and its threshold, the
/// same for every iPhone.
struct HomeAlertRows: View {
    let rows: [(kind: AlertKind, services: [String])]
    @Binding var settings: Components.Schemas.AlertSettings

    var body: some View {
        ForEach(rows, id: \.kind) { row in
            VStack(alignment: .leading, spacing: 0) {
                NotificationToggle(
                    label: row.kind.label,
                    services: row.services,
                    isOn: Binding(get: { settings.isWatched(row.kind) }, set: { settings = settings.watching(row.kind, $0) })
                )
                if settings.isWatched(row.kind) {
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
                thresholdText("After \(settings.serviceDown.afterMinutes) min without an answer")
            }
        case .diskLow:
            Stepper(value: $settings.diskLow.belowPercent, in: 1...50) {
                thresholdText("Under \(settings.diskLow.belowPercent) % free")
            }
        case .arrHealth:
            HStack {
                thresholdText("Reported")
                Spacer()
                Picker("Reported", selection: $settings.countsWarnings) {
                    Text("Errors only").tag(false)
                    Text("Warnings too").tag(true)
                }
                .pickerStyle(.menu)
                .tint(Palette.secondaryText)
            }
        }
    }

    private func thresholdText(_ text: String) -> some View {
        Text(text)
            .font(QuaiFont.subheadline.monospacedDigit())
            .foregroundStyle(Palette.secondaryText)
    }
}
