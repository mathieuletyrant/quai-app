import Foundation
import Security

/// The device token is a secret: it lives in the Keychain, never in UserDefaults. So does the
/// device key, which stays on this iPhone: it is in no backup and on no other device.
enum Keychain {
    private static let service = "com.mathieuletyrant.quai"

    static func read(_ account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// `thisDeviceOnly`: never in a backup, never moved to another iPhone.
    /// False when the Keychain didn't keep it.
    @discardableResult
    static func write(_ value: String, for account: String, thisDeviceOnly: Bool = false) -> Bool {
        delete(account)
        let accessible = thisDeviceOnly ? kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly : kSecAttrAccessibleAfterFirstUnlock
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: accessible,
            kSecValueData as String: Data(value.utf8),
        ]
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }

    static func delete(_ account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}

/// What keeps a value by account: the Keychain in the app, memory in the tests.
protocol AccountStore {
    func read(_ account: String) -> String?
    /// False when it wasn't kept.
    func write(_ value: String, for account: String) -> Bool
}

/// The Keychain the app shares with its App Intents extension.
struct KeychainStore: AccountStore {
    func read(_ account: String) -> String? { Keychain.read(account) }
    func write(_ value: String, for account: String) -> Bool { Keychain.write(value, for: account) }
}

extension AccountStore {
    /// The value at `account`. One the app kept in UserDefaults up to 3.7.1 (`keptThere` reads it,
    /// under the same key) moves here the first time it's read; it leaves UserDefaults only once
    /// kept here, so a failed write loses nothing. To remove once every iPhone runs a later
    /// version (issue #213).
    func read(_ account: String, movingFrom defaults: UserDefaults, keptThere: (UserDefaults) -> String?) -> String? {
        if let value = read(account) { return value }
        guard let value = keptThere(defaults) else { return nil }
        if write(value, for: account) { defaults.removeObject(forKey: account) }
        return value
    }
}
