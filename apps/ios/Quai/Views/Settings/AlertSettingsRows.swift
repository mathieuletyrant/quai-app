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

    /// Watched or not; the trackers' thresholds stay as they were.
    func watching(_ kind: FixKind, _ watched: Bool) -> Self {
        Self(watched: NotificationRows.choosing(kind, watched, in: self.watched), ratioThresholds: ratioThresholds)
    }

    /// The Low ratio thresholds a tracker can have, and the step between two.
    static let ratioThresholdRange = 0.05...10.0
    static let ratioThresholdStep = 0.05

    /// A tracker's Low ratio threshold as Quai Home uses it: the home's, else the one Quai Home
    /// answered with the tracker (its own warning), else 1.
    func ratioThreshold(of tracker: TrackerRatio) -> Double {
        homeThreshold(of: tracker.tracker) ?? tracker.threshold ?? 1
    }

    /// The threshold the home set for this tracker, if it did.
    func homeThreshold(of tracker: String) -> Double? {
        ratioThresholds?.first { $0.tracker == tracker }?.threshold
    }

    /// The threshold is the tracker's own warning: the home set none, and Quai Home's isn't the default 1.
    func usesOwnWarning(_ tracker: TrackerRatio) -> Bool {
        guard homeThreshold(of: tracker.tracker) == nil, let threshold = tracker.threshold else { return false }
        return threshold != 1
    }

    /// The tracker's threshold set, within its range and in hundredths; the other kinds and trackers stay as they were.
    func settingRatioThreshold(_ threshold: Double, of tracker: TrackerRatio) -> Self {
        let range = Self.ratioThresholdRange
        let clamped = min(max(threshold, range.lowerBound), range.upperBound)
        let set = Components.Schemas.RatioThreshold(tracker: tracker.tracker, threshold: (clamped * 100).rounded() / 100)
        var thresholds = ratioThresholds ?? []
        if let index = thresholds.firstIndex(where: { $0.tracker == tracker.tracker }) {
            thresholds[index] = set
        } else {
            thresholds.append(set)
        }
        return Self(watched: watched, ratioThresholds: thresholds)
    }
}

extension Components.Schemas.AlertSettings: HomeWatching {
    /// Quai's defaults, as Quai Home has them: a home that saved none has these.
    static let standard = Self(
        serviceDown: .init(enabled: true, afterMinutes: 5),
        diskLow: .init(enabled: true, belowPercent: 10),
        arrHealth: .init(enabled: true, level: .error),
        notConnectable: .init(enabled: true, afterMinutes: 15),
        vpnDown: .init(enabled: true, afterMinutes: vpnDownStandardMinutes),
        noWebhook: .init(enabled: true)
    )

    /// The minutes a VPN stays down before it is an alert, for a home that saved none.
    static let vpnDownStandardMinutes = 5

    /// Whether the home watches this kind: off, it is no alert anywhere.
    func isWatched(_ kind: AlertKind) -> Bool {
        switch kind {
        case .serviceDown: serviceDown.enabled
        case .diskLow: diskLow.enabled
        case .arrHealth: arrHealth.enabled
        case .notConnectable: notConnectable.enabled
        // Absent from a Cloud from before the VPN, where it can't happen: as the defaults have it.
        case .vpnDown: vpnDown?.enabled ?? true
        // Absent from a Quai Home from before it, which never raises it: as the defaults have it.
        case .noWebhook: noWebhook?.enabled ?? true
        }
    }

    /// Watched or not; its threshold stays as it was.
    func watching(_ kind: AlertKind, _ watched: Bool) -> Self {
        var next = self
        switch kind {
        case .serviceDown: next.serviceDown.enabled = watched
        case .diskLow: next.diskLow.enabled = watched
        case .arrHealth: next.arrHealth.enabled = watched
        case .notConnectable: next.notConnectable.enabled = watched
        case .vpnDown: next.vpnDown = .init(enabled: watched, afterMinutes: vpnDownAfterMinutes)
        case .noWebhook: next.noWebhook = .init(enabled: watched)
        }
        return next
    }

    /// The minutes the VPN stays down before it is an alert; set, the kind stays watched or not as it was.
    var vpnDownAfterMinutes: Int {
        get { vpnDown?.afterMinutes ?? Self.vpnDownStandardMinutes }
        set { vpnDown = .init(enabled: isWatched(.vpnDown), afterMinutes: newValue) }
    }

    /// The *arr problems that are alerts: warnings too, or errors only.
    var countsWarnings: Bool {
        get { arrHealth.level == .warning }
        set { arrHealth.level = newValue ? .warning : .error }
    }
}

/// Settings → To fix → This home: for each kind, whether Quai watches it; under Low ratio, each
/// tracker's threshold, the same for every iPhone.
struct HomeFixRows: View {
    let rows: [(kind: FixKind, services: [String])]
    /// The trackers followed.
    let trackers: [TrackerRatio]
    @Binding var settings: Components.Schemas.FixSettings

    var body: some View {
        ForEach(rows, id: \.kind) { row in
            VStack(alignment: .leading, spacing: 0) {
                NotificationToggle(
                    label: row.kind.label,
                    services: row.services,
                    isOn: Binding(get: { settings.isWatched(row.kind) }, set: { settings = settings.watching(row.kind, $0) }),
                    detail: row.kind.homeDetail
                )
                if row.kind == .lowRatio, settings.isWatched(.lowRatio), !trackers.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(trackers) { tracker in threshold(tracker) }
                    }
                    .padding(.horizontal, 14)
                    .padding(.bottom, 12)
                }
            }
        }
    }

    /// "C411 under 1.00", a step of 0.05 at a time; "V3X's own warning" while it is the tracker's.
    private func threshold(_ tracker: TrackerRatio) -> some View {
        Stepper(
            value: Binding(
                get: { settings.ratioThreshold(of: tracker) },
                set: { settings = settings.settingRatioThreshold($0, of: tracker) }
            ),
            in: Components.Schemas.FixSettings.ratioThresholdRange,
            step: Components.Schemas.FixSettings.ratioThresholdStep
        ) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(tracker.name) under \(Format.ratio(settings.ratioThreshold(of: tracker)))")
                    .font(QuaiFont.subheadline.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
                if settings.usesOwnWarning(tracker) {
                    Text("\(tracker.name)'s own warning")
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                }
            }
        }
    }
}

extension AlertKind {
    /// Whether the home sets when this kind is an alert: No webhook is one at once.
    var hasThreshold: Bool { self != .noWebhook }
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
                if settings.isWatched(row.kind), row.kind.hasThreshold {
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
                thresholdText(String(localized: "After \(settings.serviceDown.afterMinutes) min without an answer"))
            }
        case .diskLow:
            Stepper(value: $settings.diskLow.belowPercent, in: 1...50) {
                thresholdText(String(localized: "Under \("\(settings.diskLow.belowPercent) %") free"))
            }
        case .arrHealth:
            HStack {
                thresholdText(String(localized: "Reported"))
                Spacer()
                Picker("Reported", selection: $settings.countsWarnings) {
                    Text("Errors only").tag(false)
                    Text("Warnings too").tag(true)
                }
                .pickerStyle(.menu)
                .tint(Palette.secondaryText)
            }
        case .notConnectable:
            Stepper(value: $settings.notConnectable.afterMinutes, in: 1...240) {
                thresholdText(String(localized: "After \(settings.notConnectable.afterMinutes) min not connectable"))
            }
        case .vpnDown:
            Stepper(value: $settings.vpnDownAfterMinutes, in: 1...240) {
                thresholdText(String(localized: "After \(settings.vpnDownAfterMinutes) min down"))
            }
        case .noWebhook:
            EmptyView()
        }
    }

    private func thresholdText(_ text: String) -> some View {
        Text(text)
            .font(QuaiFont.subheadline.monospacedDigit())
            .foregroundStyle(Palette.secondaryText)
    }
}
