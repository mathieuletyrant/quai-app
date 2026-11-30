import Foundation
import Testing
@testable import Quai

struct FirstReachableTests {
    let local = URL(string: "http://umbrel.local:3078")!
    let publicURL = URL(string: "https://quai.example.com")!

    @Test func awayFromHomeThePublicAddressWinsWithoutWaitingForTheLocalOne() async throws {
        let local = local
        let started = ContinuousClock.now
        let url = try await ServerSession.firstReachable([local, publicURL]) { url in
            if url == local {
                try? await Task.sleep(for: .seconds(5))
                return .unreachable
            }
            return .reachable
        }
        #expect(url == publicURL)
        #expect(ContinuousClock.now - started < .seconds(2))
    }

    @Test func atHomeTheLocalAddressAnswersFirst() async throws {
        let publicURL = publicURL
        let url = try await ServerSession.firstReachable([local, publicURL]) { url in
            if url == publicURL { try? await Task.sleep(for: .milliseconds(200)) }
            return .reachable
        }
        #expect(url == local)
    }

    @Test func unreachableOnlyOnceEveryAddressFailed() async {
        await #expect(throws: ConnectionError.unreachable) {
            try await ServerSession.firstReachable([local, publicURL]) { _ in .unreachable }
        }
    }

    @Test func aProxyRefusalIsSaidWhenNothingElseAnswered() async {
        let publicURL = publicURL
        await #expect(throws: ConnectionError.blockedByProxy) {
            try await ServerSession.firstReachable([local, publicURL]) { url in url == publicURL ? .blocked : .unreachable }
        }
    }

    @Test func pairingKeepsTheCodesOrderAtHomeFirstWhicheverAnswered() throws {
        #expect(ServerSession.pairedURLs([local, publicURL], answered: publicURL) == [local, publicURL])
        let typed = try #require(URL(string: "http://192.168.1.10:3078"))
        #expect(ServerSession.pairedURLs([local, publicURL], answered: typed) == [typed, local, publicURL])
    }
}

struct AddressToOpenTests {
    let local = URL(string: "http://umbrel.local:3078")!
    let publicURL = URL(string: "https://quai.example.com")!

    @Test func atHomeTheLocalAddressOpens() async {
        let url = await ServerSession.addressToOpen([local, publicURL]) { _ in true }
        #expect(url == local)
    }

    @Test func awayFromHomeThePublicAddressOpens() async {
        let local = local
        let url = await ServerSession.addressToOpen([local, publicURL]) { $0 != local }
        #expect(url == publicURL)
    }

    @Test func aSingleAddressOpensWithoutAsking() async {
        let url = await ServerSession.addressToOpen([local]) { _ in
            Issue.record("A single address isn't probed")
            return false
        }
        #expect(url == local)
    }

    @Test func noAddressNothingToOpen() async {
        let url = await ServerSession.addressToOpen([]) { _ in true }
        #expect(url == nil)
    }
}

/// A store in memory, in place of the Keychain (which the simulator of the CI doesn't keep).
private final class MemoryStore: AccountStore {
    var values: [String: String] = [:]
    /// Like a Keychain that keeps nothing.
    var refuses = false

    func read(_ account: String) -> String? { values[account] }

    func write(_ value: String, for account: String) -> Bool {
        guard !refuses else { return false }
        values[account] = value
        return true
    }
}

/// On their own UserDefaults suite and a store in memory: the app's session stays untouched.
@Suite(.serialized)
struct StoredURLsTests {
    private let key = "serverURLs"
    private let urls = [URL(string: "http://umbrel.local:3078")!, URL(string: "https://cloud.quai.stream")!]

    private func userDefaults() throws -> UserDefaults {
        let defaults = try #require(UserDefaults(suiteName: "StoredURLsTests"))
        defaults.removePersistentDomain(forName: "StoredURLsTests")
        return defaults
    }

    /// An iPhone paired up to 3.7.1 has its addresses in UserDefaults only.
    @Test func addressesInUserDefaultsMoveToTheStoreOnce() throws {
        let defaults = try userDefaults()
        let store = MemoryStore()
        defaults.set(urls.map(\.absoluteString), forKey: key)
        #expect(ServerSession.storedURLs(key, defaults: defaults, store: store) == urls)
        #expect(defaults.stringArray(forKey: key) == nil)
        // Read again: from the store, where the extension finds them too.
        #expect(ServerSession.storedURLs(key, defaults: defaults, store: store) == urls)
    }

    @Test func aStoreThatKeepsNothingLosesNothing() throws {
        let defaults = try userDefaults()
        let store = MemoryStore()
        store.refuses = true
        defaults.set(urls.map(\.absoluteString), forKey: key)
        #expect(ServerSession.storedURLs(key, defaults: defaults, store: store) == urls)
        #expect(defaults.stringArray(forKey: key) == urls.map(\.absoluteString))
    }

    @Test func theStoreWinsOverWhatIsLeftInUserDefaults() throws {
        let defaults = try userDefaults()
        let store = MemoryStore()
        defaults.set(["http://old.example"], forKey: key)
        store.values[key] = #"["https://cloud.quai.stream"]"#
        #expect(ServerSession.storedURLs(key, defaults: defaults, store: store) == [urls[1]])
    }

    @Test func noAddressesAnywhereIsNone() throws {
        #expect(try ServerSession.storedURLs(key, defaults: userDefaults(), store: MemoryStore()).isEmpty)
    }

    /// The addresses as the Keychain keeps them, shared with the App Intents extension.
    @Test func readsTheAddressesBackInOrder() throws {
        let urls = try [#require(URL(string: "http://umbrel.local:3078")), #require(URL(string: "https://cloud.quai.stream"))]
        let json = try String(decoding: JSONEncoder().encode(urls.map(\.absoluteString)), as: UTF8.self)
        #expect(ServerSession.urls(fromJSON: json) == urls)
    }

    @Test func nothingFromWhatIsNotAList() {
        #expect(ServerSession.urls(fromJSON: "").isEmpty)
        #expect(ServerSession.urls(fromJSON: "{\"a\":1}").isEmpty)
    }
}
