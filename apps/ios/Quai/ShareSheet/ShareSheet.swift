import Foundation

/// What another app handed to Quai in iOS's share sheet (GLOSSARY: Share sheet).
enum Received: Equatable {
    case link(URL)
    /// Nothing Quai takes.
    case nothing

    /// The first web link handed over: a link itself, else the first one written in a text (some apps share
    /// "Watch this https://…").
    init(links: [URL], texts: [String]) {
        let written = texts.flatMap(Self.links(in:))
        if let link = (links + written).first(where: Self.isWeb) {
            self = .link(link)
        } else {
            self = .nothing
        }
    }

    /// How much of a shared text is read for a link, in characters.
    private static let readOfAText = 10_000

    private static func isWeb(_ link: URL) -> Bool {
        let scheme = link.scheme?.lowercased()
        return scheme == "http" || scheme == "https"
    }

    private static func links(in text: String) -> [URL] {
        // A link is looked for at the text's start only: a whole document shared isn't read through.
        let start = String(text.prefix(readOfAText))
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        let found = detector?.matches(in: start, options: [], range: NSRange(start.startIndex..., in: start)) ?? []
        return found.compactMap(\.url)
    }
}

/// The feature of Quai that takes what was received. A new kind of share is added here: a case of `Received`, its
/// feature, and that feature's own sheet.
enum ShareSheetFeature: Equatable {
    /// A link goes to Spotarr, which identifies it (GLOSSARY: Share).
    case spotted(link: URL)

    /// Nil when Quai takes nothing of what was received: nothing, or a link too long for Spotarr.
    init?(_ received: Received) {
        guard case let .link(link) = received, SpottedLimits.takes(link) else { return nil }
        self = .spotted(link: link)
    }

    /// Its name, at the sheet's top.
    var name: String {
        switch self {
        case .spotted: "Spotted"
        }
    }
}

/// Whether this iPhone can ask its home from the share sheet, whatever the feature.
enum ShareSheetPairing: Equatable {
    case notPaired
    /// Paired before the app signed its requests: the home knows no key of this iPhone.
    case pairAgain
    case paired(ServerSession)

    /// From what pairing stored; nil: nothing.
    init(_ session: ServerSession?) {
        guard let session else {
            self = .notPaired
            return
        }
        self = session.deviceKey == nil ? .pairAgain : .paired(session)
    }

    /// What the sheet says in one line; nil once paired.
    var line: String? {
        switch self {
        case .notPaired: "This iPhone isn't paired. Open Quai to pair it."
        case .pairAgain: "This iPhone doesn't sign its requests. Open Quai and pair it again."
        case .paired: nil
        }
    }
}
