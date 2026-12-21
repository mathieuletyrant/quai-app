import Foundation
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
        #expect(off.isWatched(.diskLow) && off.isWatched(.arrHealth) && off.isWatched(.notConnectable))
    }

    @Test func notConnectableAfterItsMinutes() {
        var settings = Components.Schemas.AlertSettings.standard
        #expect(settings.notConnectable.afterMinutes == 15)
        settings.notConnectable.afterMinutes = 30
        let off = settings.watching(.notConnectable, false)
        #expect(!off.isWatched(.notConnectable))
        #expect(off.notConnectable.afterMinutes == 30)
        #expect(off.isWatched(.serviceDown))
    }

    @Test func vpnDownAfterItsMinutes() {
        var settings = Components.Schemas.AlertSettings.standard
        #expect(settings.isWatched(.vpnDown) && settings.vpnDownAfterMinutes == 5)
        settings.vpnDownAfterMinutes = 10
        let off = settings.watching(.vpnDown, false)
        #expect(!off.isWatched(.vpnDown))
        #expect(off.vpnDownAfterMinutes == 10)
        #expect(off.isWatched(.serviceDown) && off.isWatched(.notConnectable))
        // Its minutes moved while off: still off.
        var moved = off
        moved.vpnDownAfterMinutes = 20
        #expect(!moved.isWatched(.vpnDown) && moved.vpnDown?.afterMinutes == 20)
    }

    @Test func noWebhookIsWatchedOrNotWithNoThreshold() throws {
        let settings = Components.Schemas.AlertSettings.standard
        #expect(settings.isWatched(.noWebhook) && !AlertKind.noWebhook.hasThreshold)
        #expect(AlertKind.allCases.filter { !$0.hasThreshold } == [.noWebhook])
        let off = settings.watching(.noWebhook, false)
        #expect(!off.isWatched(.noWebhook) && off.isWatched(.vpnDown))
        #expect(off.watching(.noWebhook, true).noWebhook?.enabled == true)
        // A Quai Home from before it says nothing of it: as the defaults have it, nothing made up.
        let json = #"{"serviceDown":{"enabled":true,"afterMinutes":5},"diskLow":{"enabled":true,"belowPercent":10},"arrHealth":{"enabled":true,"level":"error"},"notConnectable":{"enabled":true,"afterMinutes":15}}"#
        let before = try JSONDecoder().decode(Components.Schemas.AlertSettings.self, from: Data(json.utf8))
        #expect(before.noWebhook == nil && before.isWatched(.noWebhook))
        #expect(before.watching(.diskLow, false).noWebhook == nil)
    }

    @Test func aCloudFromBeforeTheVpnSaysNothingOfIt() throws {
        let json = #"{"serviceDown":{"enabled":true,"afterMinutes":5},"diskLow":{"enabled":true,"belowPercent":10},"arrHealth":{"enabled":true,"level":"error"},"notConnectable":{"enabled":true,"afterMinutes":15}}"#
        var settings = try JSONDecoder().decode(Components.Schemas.AlertSettings.self, from: Data(json.utf8))
        #expect(settings.vpnDown == nil)
        // As the defaults have it, and nothing is made up until it is set.
        #expect(settings.isWatched(.vpnDown) && settings.vpnDownAfterMinutes == 5)
        settings = settings.watching(.diskLow, false)
        #expect(settings.vpnDown == nil)
    }

    @Test func warningsTooOrErrorsOnly() {
        var settings = Components.Schemas.AlertSettings.standard
        #expect(!settings.countsWarnings)
        settings.countsWarnings = true
        #expect(settings.arrHealth.level == .warning)
        settings.countsWarnings = false
        #expect(settings.arrHealth.level == .error)
    }

    private func tracker(_ id: String, name: String, threshold: Double? = nil) throws -> TrackerRatio {
        let field = threshold.map { "\"threshold\":\($0)," } ?? ""
        let json = #"{"tracker":"\#(id)","name":"\#(name)",\#(field)"readings":[]}"#
        return try JSONDecoder().decode(TrackerRatio.self, from: Data(json.utf8))
    }

    @Test func aTrackersThresholdIsTheHomesElseQuaiHomesElseOne() throws {
        let v3x = try tracker("v3x", name: "V3X", threshold: 0.7)
        let c411 = try tracker("c411", name: "C411")
        let none = Components.Schemas.FixSettings.standard
        #expect(none.ratioThreshold(of: v3x) == 0.7)
        #expect(none.usesOwnWarning(v3x))
        #expect(none.ratioThreshold(of: c411) == 1)
        #expect(!none.usesOwnWarning(c411))
        #expect(try !none.usesOwnWarning(tracker("c411", name: "C411", threshold: 1)))
        // Set by the home: the home's, not the tracker's warning.
        let set = none.settingRatioThreshold(0.8, of: v3x)
        #expect(set.ratioThreshold(of: v3x) == 0.8)
        #expect(!set.usesOwnWarning(v3x))
    }

    @Test func aThresholdStepStaysInItsRangeInHundredths() throws {
        let c411 = try tracker("c411", name: "C411")
        let none = Components.Schemas.FixSettings.standard
        #expect(none.settingRatioThreshold(1.05, of: c411).homeThreshold(of: "c411") == 1.05)
        // 0.1 + 0.05 is 0.15000000000000002 in floating point.
        #expect(none.settingRatioThreshold(0.1 + 0.05, of: c411).homeThreshold(of: "c411") == 0.15)
        #expect(none.settingRatioThreshold(0, of: c411).homeThreshold(of: "c411") == 0.05)
        #expect(none.settingRatioThreshold(12, of: c411).homeThreshold(of: "c411") == 10)
    }

    /// The payload saved: the kinds watched and every tracker's threshold, whatever changed.
    @Test func savingKeepsTheOtherKindsAndTrackers() throws {
        let v3x = try tracker("v3x", name: "V3X", threshold: 0.7)
        let c411 = try tracker("c411", name: "C411")
        let settings = Components.Schemas.FixSettings.standard
            .watching(.noSource, false)
            .settingRatioThreshold(0.75, of: v3x)
            .settingRatioThreshold(1.2, of: c411)
        #expect(!settings.isWatched(.noSource))
        #expect(settings.isWatched(.lowRatio) && settings.isWatched(.ratioBack))
        #expect(settings.ratioThresholds == [.init(tracker: "v3x", threshold: 0.75), .init(tracker: "c411", threshold: 1.2)])
        // A kind turned off keeps the thresholds.
        let off = settings.watching(.lowRatio, false)
        #expect(!off.isWatched(.lowRatio))
        #expect(off.ratioThresholds == settings.ratioThresholds)
        #expect(off.watched == FixKind.allCases.filter { $0 != .noSource && $0 != .lowRatio })
    }
}
