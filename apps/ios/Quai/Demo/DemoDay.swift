import Foundation

/// A recorded answer as the demo home gives it today. The recorder marked each date it found:
/// `{"$moved": "now", "seconds": 1798222365}` followed the clock (ten minutes ago stays ten minutes
/// ago), `{"$moved": "day", …}` only the day (a release at midnight stays at midnight, on the right
/// day). Without this, Upcoming and the journal would go stale the day after the build.
struct DemoDay {
    /// When the recorder asked, and now: seconds since 1970.
    let recordedAt: Double
    let now: Double
    /// The folder of the bundle's posters. None: the answers keep the site's addresses.
    let posters: URL?

    private static let secondsPerDay = 86_400.0
    /// The answers name their posters on the site; the bundle has the same files.
    private static let sitePosters = "https://quai.stream/posters/"

    private var secondsSince: Double { now - recordedAt }
    /// Whole days in UTC, as the server counts them.
    private var daysSince: Double { (now / Self.secondsPerDay).rounded(.down) - (recordedAt / Self.secondsPerDay).rounded(.down) }

    /// The answer's JSON with its dates moved to today and its posters read from the bundle.
    func today(_ recorded: String) -> Data {
        let data = Data(recorded.utf8)
        guard let json = try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed),
              let moved = try? JSONSerialization.data(withJSONObject: moved(json), options: .fragmentsAllowed)
        else { return data }
        return moved
    }

    private func moved(_ value: Any) -> Any {
        if let list = value as? [Any] { return list.map(moved) }
        if let object = value as? [String: Any] {
            if let follows = object["$moved"] as? String { return date(object, followsNow: follows == "now") }
            return object.mapValues(moved)
        }
        if let text = value as? String { return poster(text) }
        return value
    }

    /// A marked date, moved: by the time since the recording, or by its whole days.
    private func date(_ mark: [String: Any], followsNow: Bool) -> Any {
        let moved = followsNow ? secondsSince : daysSince * Self.secondsPerDay
        if let seconds = mark["seconds"] as? Double { return Int64((seconds + moved).rounded()) }
        if let milliseconds = mark["milliseconds"] as? Double { return Int64((milliseconds + moved * 1000).rounded()) }
        if let day = mark["date"] as? String { return Self.day(day, later: daysSince) }
        return NSNull()
    }

    /// "2026-11-20", that many days later. UTC, as the server writes a day.
    private static func day(_ day: String, later days: Double) -> String {
        let written = Date.ISO8601FormatStyle().year().month().day()
        guard let date = try? Date(day, strategy: written) else { return day }
        return date.addingTimeInterval(days * secondsPerDay).formatted(written)
    }

    /// A poster of the site, as its file in the bundle: shown in airplane mode. Any other text as it is.
    private func poster(_ text: String) -> String {
        guard let posters, text.hasPrefix(Self.sitePosters) else { return text }
        let file = posters.appending(path: String(text.dropFirst(Self.sitePosters.count)))
        return FileManager.default.fileExists(atPath: file.path()) ? file.absoluteString : text
    }
}
