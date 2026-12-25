import Foundation

/// `quai://share/shr_1?source=instagram.com`: one Share, which Quai opens on its page (GLOSSARY: Share link).
/// Quai's share sheet makes it for Open in Quai.
struct ShareLink: Equatable {
    let id: String
    /// Where the Share's link comes from: its page says it until the Share is read.
    let source: String

    init?(_ url: URL) {
        guard url.scheme == "quai", url.host() == "share" else { return nil }
        let named = String(url.path(percentEncoded: false).dropFirst())
        guard !named.isEmpty, !named.contains("/") else { return nil }
        id = named
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        source = items.first { $0.name == "source" }?.value ?? ""
    }

    /// The link that names this Share.
    static func url(id: String, source: String) -> URL? {
        var link = URLComponents()
        link.scheme = "quai"
        link.host = "share"
        link.path = "/" + id
        link.queryItems = [URLQueryItem(name: "source", value: source)]
        return link.url
    }
}
