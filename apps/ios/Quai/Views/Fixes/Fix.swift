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
            let verb = deletion?.operation == .move ? "moved" : "deleted"
            return "\(title) will be \(verb) \(Fix.when(deletion?.deletesAt ?? 0))"
        case .stuckRemoval:
            return "\(title) may leave the queue \(Fix.soon(removal?.removesAt))"
        case .noSource:
            return "\(title), still without a file"
        case .notMonitored:
            return "\(title) isn't monitored"
        case .importBlocked:
            return "Import blocked · \(title)"
        case .lowRatio:
            return "\(title)'s ratio is under \(Format.ratio(ratio?.threshold ?? 1, locale: locale))"
        case .ratioBack:
            return ratio.map { "\(title)'s ratio is back: \(Format.ratio($0.ratio, locale: locale))" } ?? "\(title)'s ratio is back"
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
            parts.append("for " + Fix.elapsed(since))
        }
        if kind == .stuckRemoval, let removal {
            parts.append("\(removal.strikes) of \(removal.maxStrikes) strikes")
        }
        return parts.joined(separator: " · ")
    }

    /// What the headline doesn't say: "0.82 now. V3X warns at 0.70. Disabled, Radarr and Sonarr stop
    /// downloading from it.", "Over 1.10 again. Disabled by Quai on Nov 28."
    private func trackerDetail(locale: Locale, timeZone: TimeZone) -> String {
        guard let ratio else { return reason }
        var sentences: [String] = []
        if kind == .lowRatio {
            sentences.append("\(Format.ratio(ratio.ratio, locale: locale)) now.")
            if let warning = ratio.trackerWarning {
                sentences.append("\(title) warns at \(Format.ratio(warning, locale: locale)).")
            }
            sentences.append("Once disabled, Radarr and Sonarr stop downloading from it.")
        } else {
            sentences.append("Over \(Format.ratio(ratio.threshold + 0.1, locale: locale)) again.")
            if let disabledAt = ratio.disabledAt {
                sentences.append("Disabled by Quai on \(Date(timeIntervalSince1970: disabledAt / 1000).day(locale: locale, timeZone: timeZone)).")
            }
        }
        return sentences.joined(separator: " ")
    }

    func offers(_ action: Components.Schemas.FixAction) -> Bool { actions.contains(action) }

    private static func when(_ deletesAt: Double) -> String {
        let left = deletesAt - Date.now.timeIntervalSince1970
        if left <= 0 { return "at the next cleanup" }
        if left < 86_400 { return "within a day" }
        let days = Int((left / 86_400).rounded())
        return days == 1 ? "tomorrow" : "in \(days) days"
    }

    /// When Cleanuparr strikes next: its next queue cleaning, minutes or hours away.
    private static func soon(_ removesAt: Double?) -> String {
        guard let removesAt else { return "at Cleanuparr's next strike" }
        let minutes = Int(((removesAt - Date.now.timeIntervalSince1970) / 60).rounded(.up))
        if minutes <= 1 { return "within a minute" }
        if minutes < 120 { return "in \(minutes) min" }
        return "in \(minutes / 60) h"
    }

    private static func elapsed(_ since: Double) -> String {
        let minutes = max(0, Int((Date.now.timeIntervalSince1970 - since) / 60))
        if minutes < 60 { return "\(minutes) min" }
        if minutes < 2880 { return "\(minutes / 60) h" }
        return "\(minutes / 1440) days"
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
