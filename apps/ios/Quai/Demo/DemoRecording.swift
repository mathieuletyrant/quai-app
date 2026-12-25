import Foundation

/// What `pnpm gen:demo` recorded (`apps/cloud/test/demoAnswers/record.ts`): each read of the
/// contract with the preview server's answer, and what the demo home does with a write. The answers
/// are kept as the text they were: the demo home passes them on without knowing their shapes, so a
/// route that changes needs nothing here.
struct DemoRecording: Decodable, Sendable {
    /// When the recorder asked, in seconds since 1970: the marked dates are told from then.
    var recordedAt: Double = 0
    /// The app's own housekeeping (`PATCH /api/devices/me`): answered "done", nothing happens.
    var quiet: Set<String> = []
    /// The paths of the settings the demo home keeps once saved (`/api/devices/me/preferences`).
    var kept: Set<String> = []
    /// By `GET /api/storage?period=7d`: the method, the path, and the query sorted by name.
    var answers: [String: Answer] = [:]

    struct Answer: Decodable, Sendable {
        var status: Int
        /// The answer's JSON, its dates marked (`DemoDay`). None for an answer without a body.
        var body: String?
    }

    /// The recording in the app's bundle. Empty when a build left it out: every read then says
    /// it isn't there, which the tests catch (`DemoHomeTests`).
    static let bundled: DemoRecording = {
        guard let file = DemoHome.appBundle.url(forResource: "demo-home", withExtension: "json"),
              let data = try? Data(contentsOf: file),
              let recording = try? JSONDecoder().decode(DemoRecording.self, from: data)
        else {
            AppLog.error("The demo home's recording isn't in the app: run pnpm gen:demo", .connection)
            return DemoRecording()
        }
        return recording
    }()
}
