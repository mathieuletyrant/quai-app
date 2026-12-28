import Foundation
import Security

/// The device token is a secret: it lives in the Keychain, never in UserDefaults. So does the
/// device key, which stays on this iPhone: it is in no backup and on no other device.
enum Keychain {
    private static let service = "com.mathieuletyrant.quai"

    static func read(_ account: String) -> String? {
        lookup(account).data.flatMap { String(data: $0, encoding: .utf8) }
    }

    /// The item is there, but iOS keeps it closed: the iPhone restarted and wasn't unlocked since.
    static func isLocked(_ account: String) -> Bool { lookup(account).status == errSecInteractionNotAllowed }

    private static func lookup(_ account: String) -> (status: OSStatus, data: Data?) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        return (status, status == errSecSuccess ? item as? Data : nil)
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
