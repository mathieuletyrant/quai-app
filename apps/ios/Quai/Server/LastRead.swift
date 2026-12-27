import CryptoKit
import Foundation

/// What this iPhone last read of its home, kept in its Caches between launches: at the next launch
/// a screen shows it at once, while Quai Home is asked again. One folder per pairing, named after
/// the token's hash (never the token): another home, or this one paired again, starts with nothing.
/// A file an app from before wrote that this one can't read is not read. iOS may empty Caches at
/// any time: nothing here is the only copy of anything.
struct LastRead: Sendable, Equatable {
    let directory: URL

    /// Where every pairing's folder is: `clear` empties it.
    static var root: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appending(path: "LastRead", directoryHint: .isDirectory)
    }

    static func of(token: String, in root: URL = LastRead.root) -> LastRead {
        let hash = SHA256.hash(data: Data(token.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        return LastRead(directory: root.appending(path: hash, directoryHint: .isDirectory))
    }

    /// Writes one after the other, in the order asked: the last value read is the one kept.
    static let writes = DispatchQueue(label: "com.mathieuletyrant.quai.lastRead", qos: .utility)

    func read<Value: Decodable>(_ type: Value.Type, named name: String) -> Value? {
        guard let data = try? Data(contentsOf: file(name)) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// What was read, on its way to another thread: values of the generated client, which are
    /// plain values and Sendable; `Encodable` alone can't say so.
    private struct Read<Value: Encodable>: @unchecked Sendable {
        let value: Value
    }

    /// Kept off the main thread: a library runs to megabytes.
    func keep(_ value: some Encodable, named name: String) {
        let read = Read(value: value)
        Self.writes.async { write(read.value, named: name) }
    }

    func write(_ value: some Encodable, named name: String) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: file(name), options: .atomic)
    }

    /// Leaving a home: nothing of it stays on the iPhone. After the writes on their way, so none lands later.
    static func clear(_ root: URL = LastRead.root) {
        writes.async { try? FileManager.default.removeItem(at: root) }
    }

    private func file(_ name: String) -> URL { directory.appending(path: "\(name).json") }
}

extension LastRead {
    /// Every list kept, read back in one go, off the main thread.
    struct Lists: Sendable {
        var library: Components.Schemas.Library?
        var downloaded: Components.Schemas.Downloaded?
        var fixes: Components.Schemas.Fixes?
        var requests: Components.Schemas.MediaRequests?
        var suggestions: Components.Schemas.Suggestions?
        var seerrLists: Components.Schemas.SeerrLists?
        var spotted: Components.Schemas.Spotted?
        var upcoming: Components.Schemas.Upcoming?
        var storageWeek: Components.Schemas.Storage?
        var seedingOnly: Components.Schemas.SeedingOnly?
        var trackersTile: Components.Schemas.Trackers?
        var services: Components.Schemas.ServicesOverview?
        var devicePreferences: Components.Schemas.DevicePreferences?
    }

    func lists() -> Lists {
        Lists(
            library: read(Components.Schemas.Library.self, named: "library"),
            downloaded: read(Components.Schemas.Downloaded.self, named: "downloaded"),
            fixes: read(Components.Schemas.Fixes.self, named: "fixes"),
            requests: read(Components.Schemas.MediaRequests.self, named: "requests"),
            suggestions: read(Components.Schemas.Suggestions.self, named: "suggestions"),
            seerrLists: read(Components.Schemas.SeerrLists.self, named: "seerrLists"),
            spotted: read(Components.Schemas.Spotted.self, named: "spotted"),
            upcoming: read(Components.Schemas.Upcoming.self, named: "upcoming"),
            storageWeek: read(Components.Schemas.Storage.self, named: "storageWeek"),
            seedingOnly: read(Components.Schemas.SeedingOnly.self, named: "seedingOnly"),
            trackersTile: read(Components.Schemas.Trackers.self, named: "trackersTile"),
            services: read(Components.Schemas.ServicesOverview.self, named: "services"),
            devicePreferences: read(Components.Schemas.DevicePreferences.self, named: "devicePreferences")
        )
    }
}
