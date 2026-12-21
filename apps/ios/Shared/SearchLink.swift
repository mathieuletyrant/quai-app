import Foundation

/// `quai://search`, opened by the Lock Screen widget, and `quai://search?listen=1` by the control:
/// the Search tab, the keyboard up or already listening. `quai://search?query=Dune`, from another
/// app that only knows a name: the Search on that text.
struct SearchLink: Equatable {
    var listen: Bool
    /// The text to search, when the link names one.
    var query: String?
    /// Tells two taps on the same link apart, so the second one opens the search again.
    var id = UUID()

    init(listen: Bool) {
        self.listen = listen
    }

    init?(_ url: URL) {
        guard url.scheme == "quai", url.host() == "search" else { return nil }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        listen = items.contains { $0.name == "listen" && $0.value == "1" }
        let text = items.first { $0.name == "query" }?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
        query = text?.isEmpty == false ? text : nil
    }

    static func url(listen: Bool) -> URL {
        // swiftlint:disable:next force_unwrapping - two constant URLs, both valid
        URL(string: listen ? "quai://search?listen=1" : "quai://search")!
    }
}
