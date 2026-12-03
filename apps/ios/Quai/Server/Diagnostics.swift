import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// What to paste in a bug report from the app: its build, the versions on both sides, the
/// connection and its last error. Never a token, a key or an address of a service.
enum Diagnostics {
    struct Facts: Equatable {
        /// "2.6.0 (202612031820)".
        var app: String
        /// "iOS 27.2".
        var system: String
        /// The Quai Cloud's host this iPhone uses.
        var server: String?
        var status: String
        var lastError: String?
        var homeVersion: String?
        var cloudVersion: String?
        /// The newer Quai Home that is out.
        var update: String?
        /// "production", or "development" for an Xcode build.
        var push: String
    }

    /// One line per fact, the ones not known left out.
    static func report(_ facts: Facts, at date: Date) -> String {
        let lines: [String?] = [
            "Quai app \(facts.app) on \(facts.system)",
            "Push: \(facts.push)",
            "Quai Cloud: \(facts.server ?? "not paired")",
            "Connection: \(facts.status)",
            facts.lastError.map { "Last error: \($0)" },
            facts.homeVersion.map { "Quai Home: \($0)" },
            facts.cloudVersion.map { "Quai Cloud version: \($0)" },
            facts.update.map { "Update available: Quai Home \($0)" },
            "Report made: \(date.formatted(.iso8601))",
        ]
        return lines.compactMap(\.self).joined(separator: "\n")
    }

    /// "2.6.0 (202612031820)", from the bundle's version and build.
    static func appVersion(_ bundle: Bundle) -> String {
        let version = bundle.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        let build = bundle.infoDictionary?["CFBundleVersion"] as? String ?? "?"
        return "\(version) (\(build))"
    }

    @MainActor static var systemVersion: String {
        #if canImport(UIKit)
        "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)"
        #else
        ProcessInfo.processInfo.operatingSystemVersionString
        #endif
    }
}
