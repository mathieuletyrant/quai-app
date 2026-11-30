import Foundation
import Security

/// The device token is a secret: it lives in the Keychain, never in UserDefaults. So does the
/// device key, which stays on this iPhone: it is in no backup and on no other device.
enum Keychain {
    static let defaultService = "com.mathieuletyrant.quai"

    static func read(_ account: String, service: String = defaultService) -> String? {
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
    static func write(_ value: String, for account: String, thisDeviceOnly: Bool = false, service: String = defaultService) {
        delete(account, service: service)
        let accessible = thisDeviceOnly ? kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly : kSecAttrAccessibleAfterFirstUnlock
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: accessible,
            kSecValueData as String: Data(value.utf8),
        ]
        SecItemAdd(query as CFDictionary, nil)
    }

    static func delete(_ account: String, service: String = defaultService) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }

    /// The value at `account`. One the app kept in UserDefaults up to 3.7.1 (`keptThere` reads it,
    /// under the same key) moves here the first time it's read: the Keychain is what the App
    /// Intents extension shares with the app. To remove once every iPhone runs a later version.
    static func read(
        _ account: String,
        movingFrom defaults: UserDefaults,
        service: String = defaultService,
        keptThere: (UserDefaults) -> String?
    ) -> String? {
        if let value = read(account, service: service) { return value }
        guard let value = keptThere(defaults) else { return nil }
        write(value, for: account, service: service)
        defaults.removeObject(forKey: account)
        return value
    }
}
