import Foundation

typealias IdentificationState = Components.Schemas.IdentificationState

extension IdentificationState {
    /// Queued or processing: Spotarr still works on it, so its Share is read again.
    var isIdentifying: Bool { self == .queued || self == .processing }
}

/// How Spotted, a Share's page, the Spotted tile and the share sheet read again while an Identification is on its way
/// (GLOSSARY: Follow).
enum SpottedFollow {
    static let period = Duration.seconds(3)

    /// Reads again every period, until its task is cancelled.
    @MainActor static func each(_ read: @MainActor () async -> Void) async {
        while !Task.isCancelled {
            try? await Task.sleep(for: period)
            if Task.isCancelled { return }
            await read()
        }
    }
}

/// What Spotarr takes, as Quai Home checks it (`NewShare`, `RetryIdentification` in the contract).
enum SpottedLimits {
    /// The longest link, in characters.
    static let link = 2000
    /// The longest Hint, in characters.
    static let hint = 500

    /// A web link: http or https.
    static func isWeb(_ link: URL) -> Bool {
        let scheme = link.scheme?.lowercased()
        return scheme == "http" || scheme == "https"
    }

    /// A web link short enough: the only thing sent to Spotarr. A `URL` writes itself in ASCII, so its characters
    /// count as Quai Home counts them.
    static func takes(_ link: URL) -> Bool {
        isWeb(link) && link.absoluteString.count <= Self.link
    }
}
