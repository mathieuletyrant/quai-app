import Foundation

typealias Candidate = Components.Schemas.Candidate
typealias IdentificationEffort = Components.Schemas.IdentificationEffort

extension IdentificationEffort {
    /// The three, in order: the retry's choice.
    static let inOrder: [IdentificationEffort] = [.low, .medium, .high]

    var label: String {
        switch self {
        case .low: "Low"
        case .medium: "Medium"
        case .high: "High"
        }
    }
}

// A Share's page (GLOSSARY: Share), in the words the iPhone shows it.
extension Components.Schemas.Share {
    /// Its page's title: the caption Spotarr read, else where the link comes from.
    var heading: String {
        let caption = clues.caption?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return caption.isEmpty ? source : caption
    }

    /// Under the title: "instagram.com · @cinema · 2 hours ago".
    func byline(now: Date = .now, locale: Locale = .current) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.dateTimeStyle = .named
        // A clock a little ahead of the iPhone's: never "in 3 seconds".
        let when = formatter.localizedString(for: min(Date(timeIntervalSince1970: sharedAt), now), relativeTo: now)
        return ([source, clues.author, when] as [String?]).compactMap(\.self).joined(separator: " · ")
    }

    /// How Spotarr identified: "Clues" (GLOSSARY: never "AI" in words people read), or "Link" when the link
    /// names the title itself; a way this version doesn't know, in Spotarr's word.
    var methodLabel: String? {
        switch method {
        case "llm": "Clues"
        case "directId": "Link"
        default: method
        }
    }

    /// "23 s": how long the Identification took.
    var tookLabel: String? {
        tookSeconds.map { "\(Int($0.rounded())) s" }
    }

    /// Why it failed, in Spotarr's words; nil unless it did.
    var failure: String? {
        identification == .failed ? error : nil
    }
}

extension Candidate {
    /// "92%": how sure Spotarr is; nil for a link that names the title itself.
    var sure: String? { confidence.map(Format.percent) }
}
