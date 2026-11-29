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
}
