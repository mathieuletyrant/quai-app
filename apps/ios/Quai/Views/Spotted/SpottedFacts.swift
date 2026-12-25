import SwiftUI

/// What a poster of Spotted can say of its title, over its image, in the order it says it: what
/// Spotarr knows and the Library doesn't.
enum SpottedFact: String, CaseIterable, Identifiable {
    case source, sure
    var id: Self { self }

    /// Under it, Spotarr is unsure enough of a title to say so on its poster.
    static let unsureUnder = 0.7

    var label: String {
        switch self {
        case .source: "Source"
        case .sure: "How sure"
        }
    }

    /// "instagram", "41%"; nil for a title Spotarr is sure of, or gave no confidence for.
    func text(of spotted: SpottedTitle) -> String? {
        switch self {
        case .source: Self.site(of: spotted.source)
        case .sure: spotted.confidence.flatMap { $0 < Self.unsureUnder ? Format.percent($0) : nil }
        }
    }

    /// The same, as VoiceOver says it.
    func spoken(of spotted: SpottedTitle) -> String? {
        guard let text = text(of: spotted) else { return nil }
        return switch self {
        case .source: "from \(text)"
        case .sure: "\(text) sure"
        }
    }

    /// "instagram" of "www.instagram.com": a poster has no room for more.
    static func site(of source: String) -> String {
        let parts = source.split(separator: ".").filter { $0 != "www" && $0 != "m" }
        return parts.count > 1 ? parts.dropLast().joined(separator: ".") : source
    }
}

/// The facts Spotted's posters say on this iPhone, kept as their names ("source,sure"): both until it chooses.
struct SpottedFacts: RawRepresentable, Equatable {
    static let storageKey = "spottedPosterFacts"
    private(set) var chosen: Set<SpottedFact> = Set(SpottedFact.allCases)

    init(_ chosen: Set<SpottedFact> = Set(SpottedFact.allCases)) { self.chosen = chosen }

    /// A name this version doesn't know is left out.
    init(rawValue: String) { chosen = Set(rawValue.split(separator: ",").compactMap { SpottedFact(rawValue: String($0)) }) }

    var rawValue: String { SpottedFact.allCases.filter(chosen.contains).map(\.rawValue).joined(separator: ",") }

    subscript(fact: SpottedFact) -> Bool {
        get { chosen.contains(fact) }
        set { if newValue { chosen.insert(fact) } else { chosen.remove(fact) } }
    }

    /// What a poster says of this title, in order: only the facts chosen that it has.
    func texts(of spotted: SpottedTitle) -> [String] {
        SpottedFact.allCases.filter(chosen.contains).compactMap { $0.text(of: spotted) }
    }
}

extension SpottedTitle {
    /// Under a poster: "2 days ago · ★ 7.6"; when it was spotted, then its rating if it has one.
    func caption(now: Date = .now, locale: Locale = .current) -> String {
        ([when(now: now, locale: locale), Rating.label(title.rating)] as [String?]).compactMap(\.self).joined(separator: " · ")
    }

    /// On the Spotted tile's Latest view: "Movie · 2025 · ★ 7.6"; what it is, then its rating if it has one.
    var factsLine: String {
        ([title.facts, Rating.label(title.rating)] as [String?]).compactMap(\.self).joined(separator: " · ")
    }

    /// On the Spotted tile's Latest view: "instagram · 2 days ago"; where its link comes from, then when.
    func sourceLine(now: Date = .now, locale: Locale = .current) -> String {
        "\(SpottedFact.site(of: source)) · \(when(now: now, locale: locale))"
    }

    /// When it was spotted, from now: "2 days ago".
    private func when(now: Date, locale: Locale) -> String {
        SpottedWhen.ago(spottedAt, now: now, locale: locale)
    }

    /// A cell as VoiceOver says it: its title, whether it is in library, then the facts its poster shows.
    func spoken(facts: SpottedFacts) -> String {
        let said = SpottedFact.allCases.filter { facts[$0] }.compactMap { $0.spoken(of: self) }
        return ([spoken] + said).joined(separator: ", ")
    }
}

/// When a Share was sent, as Spotted and a Share's page say it.
enum SpottedWhen {
    /// "2 days ago", "yesterday": epoch seconds, from now.
    static func ago(_ seconds: Double, now: Date, locale: Locale) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.dateTimeStyle = .named
        // A clock a little ahead of the iPhone's: never "in 3 seconds".
        return formatter.localizedString(for: min(Date(timeIntervalSince1970: seconds), now), relativeTo: now)
    }
}
