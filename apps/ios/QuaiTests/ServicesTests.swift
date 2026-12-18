import Foundation
import Testing
@testable import Quai

struct ServicesTests {
    private func overview(_ json: String) throws -> Components.Schemas.ServicesOverview {
        try JSONDecoder().decode(Components.Schemas.ServicesOverview.self, from: Data(json.utf8))
    }

    @Test func aServiceWithWebAddressesHasASiteOneWithoutHasNone() throws {
        let services = try overview(#"{"items":[{"service":"jellyfin","answers":true,"webUrls":["http://umbrel.local:8096","https://jellyfin.example.com"]},{"service":"seerr","answers":true}]}"#)
        #expect(services.items[0].hasSite)
        #expect(services.items[0].webUrls == ["http://umbrel.local:8096", "https://jellyfin.example.com"])
        #expect(!services.items[1].hasSite)
    }

    @Test func theRowSaysWhetherItAnswersAndSinceWhenNot() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"sonarr","answers":false},{"service":"seerr","answers":false,"notAnsweringSince":0}]}"#)
        #expect(services.items[0].stateLine == "Answers")
        #expect(services.items[1].stateLine == "Didn't answer")
        #expect(services.items[2].stateLine.hasPrefix("No answer since "))
        #expect(services.headline == "1 of 3 answer")
    }

    @Test func gluetunSaysItsVpnUnderItsName() throws {
        let services = try overview(#"{"items":[{"service":"gluetun","answers":true,"details":["VPN up · Amsterdam, Netherlands","185.107.56.20 · port 51413 forwarded"],"webUrls":["http://umbrel.local:8000"]},{"service":"gluetun","answers":true,"details":["VPN stopped"]},{"service":"gluetun","answers":false,"details":["VPN up"]},{"service":"radarr","answers":true}]}"#)
        #expect(services.items[0].name == "Gluetun")
        #expect(services.items[0].lines == ["VPN up · Amsterdam, Netherlands", "185.107.56.20 · port 51413 forwarded"])
        // No site set: said once, on the last line.
        #expect(services.items[1].lines == ["VPN stopped · no site set"])
        // Not answering: that, not what it last said.
        #expect(services.items[2].lines == ["Didn't answer · no site set"])
        // A service that says nothing of itself: whether it answers.
        #expect(services.items[3].lines == ["Answers · no site set"])
    }
}
