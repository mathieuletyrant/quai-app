import SwiftUI

extension Components.Schemas.Fix: Identifiable {}

extension Components.Schemas.Fix {
    /// The kind's symbol and color, as in the mockups.
    var symbol: (name: String, color: Color) {
        switch kind {
        case .plannedDeletion: ("trash", Palette.toFix)
        case .stuckRemoval: ("xmark.bin", Palette.downloads)
        case .noSource: ("magnifyingglass", Palette.downloads)
        case .notMonitored: ("eye.slash", Palette.downloads)
        case .importBlocked: ("exclamationmark.triangle", Palette.alert)
        case .lowRatio: ("arrow.up.arrow.down", Palette.toFix)
        case .ratioBack: ("arrow.up.arrow.down", Palette.ok)
        }
    }

    /// About a tracker rather than a title: no poster, the tracker's symbol.
    var isAboutTracker: Bool { kind == .lowRatio || kind == .ratioBack }

    var serviceName: String { service.name }

    /// "Up will be deleted in 5 days", "The Wild Robot may leave the queue in 4 min", "Runner, still without a file",
    /// "Spring isn't monitored", "Import blocked · Mouse", "V3X's ratio is under 1.00", "C411's ratio is back: 1.14"
    var headline: String {
        headline(locale: .current)
    }

    func headline(locale: Locale) -> String {
        switch kind {
        case .plannedDeletion:
            let deletesAt = deletion?.deletesAt ?? 0
            return deletion?.operation == .move ? Fix.moved(title, at: deletesAt) : Fix.deleted(title, at: deletesAt)
        case .stuckRemoval:
            return Fix.leavingQueue(title, at: removal?.removesAt)
        case .noSource:
            return String(localized: "\(title), still without a file")
        case .notMonitored:
            return String(localized: "\(title) isn't monitored")
        case .importBlocked:
            return String(localized: "Import blocked · \(title)")
        case .lowRatio:
            let threshold = Format.ratio(ratio?.threshold ?? 1, locale: locale)
            return String(localized: "\(title)'s ratio is under \(threshold)")
        case .ratioBack:
            guard let ratio else { return String(localized: "\(title)'s ratio is back") }
            let now = Format.ratio(ratio.ratio, locale: locale)
            return String(localized: "\(title)'s ratio is back: \(now)")
        }
    }

    /// "Radarr · No release grabbed since it was added · for 3 h", "Cleanuparr · Stalled, no progress · 2 of 3 strikes";
    /// a tracker's: its reason, then its own warning or when Quai disabled it.
    var detail: String {
        detail(locale: .current, timeZone: .current)
    }

    func detail(locale: Locale, timeZone: TimeZone) -> String {
        if isAboutTracker { return trackerDetail(locale: locale, timeZone: timeZone) }
        var parts = [serviceName, reason]
        if kind == .noSource, let since {
            parts.append(Fix.elapsed(since))
        }
        if kind == .stuckRemoval, let removal {
            parts.append(String(localized: "\(removal.strikes) of \(removal.maxStrikes) strikes"))
        }
        return parts.joined(separator: " · ")
    }

    /// What the headline doesn't say: "0.82 now. V3X warns at 0.70. Disabled, Radarr and Sonarr stop
    /// downloading from it.", "Over 1.10 again. Disabled by Quai on Nov 28."
    private func trackerDetail(locale: Locale, timeZone: TimeZone) -> String {
        guard let ratio else { return reason }
        var sentences: [String] = []
        if kind == .lowRatio {
            let now = Format.ratio(ratio.ratio, locale: locale)
            sentences.append(String(localized: "\(now) now."))
            if let warning = ratio.trackerWarning {
                let warnsAt = Format.ratio(warning, locale: locale)
                sentences.append(String(localized: "\(title) warns at \(warnsAt)."))
            }
            sentences.append(String(localized: "Once disabled, Radarr and Sonarr stop downloading from it."))
        } else {
            let over = Format.ratio(ratio.threshold + 0.1, locale: locale)
            sentences.append(String(localized: "Over \(over) again."))
            if let disabledAt = ratio.disabledAt {
                let day = Date(timeIntervalSince1970: disabledAt / 1000).day(locale: locale, timeZone: timeZone)
                sentences.append(String(localized: "Disabled by Quai on \(day)."))
            }
        }
        return sentences.joined(separator: " ")
    }

    func offers(_ action: Components.Schemas.FixAction) -> Bool { actions.contains(action) }

    /// "Up will be deleted in 5 days": the whole sentence for each delay, so each can be translated.
    private static func deleted(_ title: String, at deletesAt: Double) -> String {
        let left = deletesAt - Date.now.timeIntervalSince1970
        if left <= 0 { return String(localized: "\(title) will be deleted at the next cleanup") }
        if left < 86_400 { return String(localized: "\(title) will be deleted within a day") }
        let days = Int((left / 86_400).rounded())
        if days == 1 { return String(localized: "\(title) will be deleted tomorrow") }
        return String(localized: "\(title) will be deleted in \(days) days")
    }

    /// The same for a deletion that moves the files: "Up will be moved in 5 days".
    private static func moved(_ title: String, at deletesAt: Double) -> String {
        let left = deletesAt - Date.now.timeIntervalSince1970
        if left <= 0 { return String(localized: "\(title) will be moved at the next cleanup") }
        if left < 86_400 { return String(localized: "\(title) will be moved within a day") }
        let days = Int((left / 86_400).rounded())
        if days == 1 { return String(localized: "\(title) will be moved tomorrow") }
        return String(localized: "\(title) will be moved in \(days) days")
    }

    /// When Cleanuparr strikes next: its next queue cleaning, minutes or hours away.
    private static func leavingQueue(_ title: String, at removesAt: Double?) -> String {
        guard let removesAt else { return String(localized: "\(title) may leave the queue at Cleanuparr's next strike") }
        let minutes = Int(((removesAt - Date.now.timeIntervalSince1970) / 60).rounded(.up))
        if minutes <= 1 { return String(localized: "\(title) may leave the queue within a minute") }
        if minutes < 120 { return String(localized: "\(title) may leave the queue in \(minutes) min") }
        let hours = minutes / 60
        return String(localized: "\(title) may leave the queue in \(hours) h")
    }

    /// "for 3 h": how long a title has had no source.
    private static func elapsed(_ since: Double) -> String {
        let minutes = max(0, Int((Date.now.timeIntervalSince1970 - since) / 60))
        if minutes < 60 { return String(localized: "for \(minutes) min") }
        let hours = minutes / 60, days = minutes / 1440
        if minutes < 2880 { return String(localized: "for \(hours) h") }
        return String(localized: "for \(days) days")
    }
}

extension Components.Schemas.FixService {
    /// The service as the app names it.
    var name: String {
        switch self {
        case .radarr: "Radarr"
        case .sonarr: "Sonarr"
        case .reclaimerr: "Reclaimerr"
        case .maintainerr: "Maintainerr"
        case .cleanuparr: "Cleanuparr"
        case .prowlarr: "Prowlarr"
        }
    }
}
