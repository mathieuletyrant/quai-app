import Testing
@testable import Quai

struct AlertSettingsTests {
    @Test func turningAKindKeepsItsThreshold() {
        var settings = Components.Schemas.AlertSettings.standard
        settings.serviceDown.afterMinutes = 15
        let off = settings.turning(.serviceDown, on: false)
        #expect(!off.isOn(.serviceDown))
        #expect(off.serviceDown.afterMinutes == 15)
        #expect(off.turning(.serviceDown, on: true).isOn(.serviceDown))
        #expect(off.isOn(.diskLow) && off.isOn(.arrHealth) && off.isOn(.plannedDeletion))
    }

    @Test func warningsTooOrErrorsOnly() {
        var settings = Components.Schemas.AlertSettings.standard
        #expect(!settings.hearsWarnings)
        settings.hearsWarnings = true
        #expect(settings.arrHealth.level == .warning)
        settings.hearsWarnings = false
        #expect(settings.arrHealth.level == .error)
    }
}
