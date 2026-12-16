import Foundation

/// What the console's QR code holds:
/// `quai://pair?code=ABCD2345&url=http://umbrel.local:3078&url=…&header=CF-Access-Client-Id%3A%20…`.
/// `header` items are the access headers of the proxy in front of Quai Cloud (`QUAI_CLOUD_PUBLIC_HEADERS`).
/// `console` items are Quai Home's console: where it was open when it showed the code, then its
/// public address (`QUAI_CONSOLE_PUBLIC_URL`) when it's another.
struct PairingLink: Equatable {
    var code: String
    var serverURLs: [URL]
    var accessHeaders: [AccessHeader]
    var consoleURLs: [URL]

    init(code: String, serverURLs: [URL], accessHeaders: [AccessHeader] = [], consoleURLs: [URL] = []) {
        self.code = code
        self.serverURLs = serverURLs
        self.accessHeaders = accessHeaders
        self.consoleURLs = consoleURLs
    }

    init?(_ url: URL) {
        guard url.scheme == "quai", url.host() == "pair",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty
        else { return nil }
        self.code = code
        serverURLs = items.filter { $0.name == "url" }.compactMap { $0.value.flatMap(URL.init(string:)) }
        accessHeaders = items.filter { $0.name == "header" }.compactMap { $0.value.flatMap(AccessHeader.init(pair:)) }
        consoleURLs = items.filter { $0.name == "console" }
            .compactMap { $0.value.flatMap(URL.init(string:)) }
            .filter { $0.scheme == "http" || $0.scheme == "https" }
    }
}

extension PairingLink {
    /// Our Quai Cloud, which most homes link to.
    static let hostedCloud = "https://cloud.quai.stream"
    /// The demo home (GLOSSARY: Demo home). Its code is public, and any number of iPhones pair with it.
    static let demo = PairingLink(code: "QUAIDEMO", serverURLs: [URL(string: "https://demo.quai.stream")].compactMap(\.self))

    /// App Review's own (GLOSSARY: Review home).
    static let review = PairingLink(code: "QUAIREVIEW", serverURLs: [URL(string: "https://review.quai.stream")].compactMap(\.self))
    private static let madeUp = [demo, review]

    /// Whether this server is a made-up home's: the demo home's, or App Review's.
    static func isDemo(_ server: URL?) -> Bool {
        guard let host = server?.host() else { return false }
        return madeUp.contains { $0.serverURLs.first?.host() == host }
    }

    /// What a QR code holds, when it is the console's.
    init?(scanned text: String) {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)) else { return nil }
        self.init(url)
    }

    /// A code and an address typed by hand; none until both can be one. A made-up home's code goes
    /// to it whatever the address: App Review types one, and the address is filled in with ours.
    init?(typedCode: String, address: String) {
        let code = typedCode.trimmingCharacters(in: .whitespaces)
        if let home = Self.madeUp.first(where: { $0.code == code.uppercased() }) {
            self = home
            return
        }
        guard !code.isEmpty,
              let url = URL(string: address.trimmingCharacters(in: .whitespaces)),
              url.scheme == "https" || url.scheme == "http", url.host() != nil
        else { return nil }
        self.init(code: code, serverURLs: [url])
    }
}
