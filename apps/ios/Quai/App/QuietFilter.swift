import AppIntents

/// Quai's Focus filter (iPhone Settings → Focus → a Focus → Add Filter → Quai). While a Focus that
/// has it on is on, this iPhone is quiet: a download starts no Live Activity, Quai notifies it once
/// ready instead. Built into the app and into the App Intents extension (`QuaiIntents`): iOS runs it
/// in the app while the app runs, in the extension otherwise, so a Focus that starts or ends with
/// Quai closed still says so. A filter in the app alone was skipped whenever iOS would have had to
/// launch the app for it.
struct QuietFilter: SetFocusFilterIntent {
    static let title: LocalizedStringResource = "Quiet downloads"
    static let description: IntentDescription? = IntentDescription(
        "Downloads notify you once ready, without a Live Activity."
    )

    /// iOS runs `perform` again with the default when the Focus ends: off is the default.
    @Parameter(title: "Notify only when ready", default: false)
    var quiet: Bool

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: quiet ? "Downloads: notify when ready" : "Downloads: Live Activities")
    }

    /// Quiet as the Focus filter is now: off while no Focus with the filter is on. Nil when iOS
    /// can't say.
    static func isQuiet() async -> Bool? {
        try? await current.quiet
    }

    func perform() async throws -> some IntentResult {
        await PendingReports.report(.quiet(quiet))
        return .result()
    }
}
