import Foundation
import Testing
@testable import Quai

/// Low ratio and Ratio back on the To fix list: what their cards say and the services they come from.
struct RatioFixTests {
    private let english = Locale(identifier: "en_US")

    private func fix(kind: String, reason: String, ratio: String) throws -> Fix {
        let json = #"{"id":"x","kind":"\#(kind)","service":"prowlarr","title":"V3X","reason":"\#(reason)","actions":[],"ratio":\#(ratio)}"#
        return try JSONDecoder().decode(Fix.self, from: Data(json.utf8))
    }

    @Test func lowRatioSaysTheThresholdThenTheTrackersOwnWarning() throws {
        let low = try fix(
            kind: "lowRatio",
            reason: "V3X's ratio is 0.82, under 1.00",
            ratio: #"{"tracker":"v3x","ratio":0.82,"threshold":1,"trackerWarning":0.7}"#
        )
        #expect(low.headline(locale: english) == "V3X's ratio is under 1.00")
        #expect(low.detail(locale: english, timeZone: .gmt) == "0.82 now. V3X warns at 0.70. Once disabled, Radarr and Sonarr stop downloading from it.")
        #expect(low.isAboutTracker)
        // Without a warning of its own: no word of it.
        let plain = try fix(kind: "lowRatio", reason: "V3X's ratio is 0.82, under 0.90", ratio: #"{"tracker":"v3x","ratio":0.82,"threshold":0.9}"#)
        #expect(plain.headline(locale: english) == "V3X's ratio is under 0.90")
        #expect(plain.detail(locale: english, timeZone: .gmt) == "0.82 now. Once disabled, Radarr and Sonarr stop downloading from it.")
    }

    @Test func ratioBackSaysTheRatioThenWhenQuaiDisabledIt() throws {
        // 2026-11-28 10:00 UTC.
        let back = try fix(
            kind: "ratioBack",
            reason: "V3X's ratio is back to 1.14, over 1.10",
            ratio: #"{"tracker":"v3x","ratio":1.14,"threshold":1,"disabledAt":1795860000000}"#
        )
        #expect(back.headline(locale: english) == "V3X's ratio is back: 1.14")
        #expect(back.detail(locale: english, timeZone: .gmt) == "Over 1.10 again. Disabled by Quai on Nov 28.")
        let undated = try fix(kind: "ratioBack", reason: "V3X's ratio is back to 1.14, over 1.10", ratio: #"{"tracker":"v3x","ratio":1.14,"threshold":1}"#)
        #expect(undated.detail(locale: english, timeZone: .gmt) == "Over 1.10 again.")
    }

    @Test func bothComeFromProwlarrAndAreNotifiedByDefault() {
        #expect(FixKind.lowRatio.reached(by: ["radarr", "prowlarr"]) == ["prowlarr"])
        #expect(FixKind.ratioBack.reached(by: ["radarr", "sonarr"]) == nil)
        #expect(FixKind.lowRatio.label == "Low ratio")
        #expect(FixKind.ratioBack.label == "Ratio back")
        #expect(FixKind.ratioBack.homeDetail == "A disabled tracker to enable again")
        #expect(FixKind.lowRatio.homeDetail == nil)
        #expect(FixKind.notifiedByDefault.contains(.lowRatio) && FixKind.notifiedByDefault.contains(.ratioBack))
        #expect(Components.Schemas.FixService.prowlarr.name == "Prowlarr")
    }
}
