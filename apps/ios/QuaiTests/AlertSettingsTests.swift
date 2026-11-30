import Testing
@testable import Quai

struct AlertSettingsTests {
    @Test func aKindTheHomeStopsWatchingKeepsItsThreshold() {
        var settings = Components.Schemas.AlertSettings.standard
        settings.serviceDown.afterMinutes = 15
        let off = settings.watching(.serviceDown, false)
        #expect(!off.isWatched(.serviceDown))
        #expect(off.serviceDown.afterMinutes == 15)
        #expect(off.watching(.serviceDown, true).isWatched(.serviceDown))
        #expect(off.isWatched(.diskLow) && off.isWatched(.arrHealth))
    }

    @Test func warningsTooOrErrorsOnly() {
        var settings = Components.Schemas.AlertSettings.standard
        #expect(!settings.countsWarnings)
        settings.countsWarnings = true
        #expect(settings.arrHealth.level == .warning)
        settings.countsWarnings = false
        #expect(settings.arrHealth.level == .error)
    }
}
