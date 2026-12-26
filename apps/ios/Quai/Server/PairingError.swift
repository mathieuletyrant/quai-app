import Foundation

/// Why a pairing failed, naming the Quai Cloud that was asked: a code says nothing of a wrong address, a
/// local address or a proxy, so the one who pairs needs it to know what to change.
struct PairingError: LocalizedError, Equatable {
    let reason: ConnectionError
    /// The Quai Cloud's addresses, as the QR code listed them or as typed.
    let asked: [URL]

    /// The failure of a pairing, as it is said; one that isn't Quai's (a cancelled call, say) stays itself.
    static func naming(_ asked: [URL], in error: any Error) -> any Error {
        if let reason = error.quaiError as? ConnectionError { return PairingError(reason: reason, asked: asked) }
        return error.isConnectionFailure ? PairingError(reason: .unreachable, asked: asked) : error
    }

    var errorDescription: String? {
        guard !asked.isEmpty else { return String(localized: "This QR code holds no Quai Cloud address. Show a new one in the console.") }
        return switch reason {
        case .invalidCode:
            String(localized: "\(names) doesn't know this code: mistyped, already used or expired. Show a new one in the console, and check that your Quai Home links to this Quai Cloud.")
        case .homeOffline:
            String(localized: "\(names) has no Quai Home connected. Check that yours runs, and that it links to this Quai Cloud.")
        case .unreachable where asked.allSatisfy(\.isLocal):
            String(localized: "Can't reach \(names), a local address. Connect this iPhone to your home's Wi-Fi, then try again.")
        case .unreachable:
            String(localized: "Can't reach \(names). Check the address and this iPhone's connection, then try again.")
        case .blockedByProxy:
            String(localized: "A proxy in front of \(names) refused this iPhone. Check the access headers set on your Quai Cloud, then scan the QR code, which carries them.")
        default:
            reason.errorDescription
        }
    }

    /// "umbrel.local:3078 or quai.example.com". Its "or" in the app's language, not the iPhone's: it sits in the app's sentence.
    private var names: String {
        let language = Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en")
        return asked.map(\.hostAndPort).formatted(.list(type: .or).locale(language))
    }
}

extension URL {
    /// "umbrel.local:3078", "quai.example.com".
    var hostAndPort: String {
        guard let host = host() else { return absoluteString }
        return port.map { "\(host):\($0)" } ?? host
    }

    /// Whether only the home's network knows this address: a private IP, or a name no public DNS holds.
    var isLocal: Bool {
        guard let host = host()?.lowercased() else { return false }
        if host.contains(":") { return ["fe80:", "fc", "fd", "::1"].contains { host.hasPrefix($0) } }
        let octets = host.split(separator: ".").map { UInt8($0) }
        if octets.count == 4, let first = octets[0], let second = octets[1] {
            return switch (first, second) {
            case (10, _), (127, _), (192, 168), (169, 254), (172, 16...31): true
            default: false
            }
        }
        return !host.contains(".") || [".local", ".lan", ".home", ".internal", ".home.arpa"].contains { host.hasSuffix($0) }
    }
}
