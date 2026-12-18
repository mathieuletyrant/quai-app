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

    @Test func aServiceThatDoesntAnswerSaysSoAndSinceWhen() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"sonarr","answers":false},{"service":"seerr","answers":false,"notAnsweringSince":0}]}"#)
        #expect(services.items[1].stateLine == "Didn't answer")
        #expect(services.items[2].stateLine.hasPrefix("No answer since "))
        #expect(services.headline == "1 of 3 answer")
    }

    @Test func theServicesThatDontAnswerComeFirstTheOthersInTheGrid() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"sonarr","answers":false},{"service":"seerr","answers":true}]}"#)
        #expect(services.notAnswering.map(\.id) == ["sonarr"])
        #expect(services.answering.map(\.id) == ["radarr", "seerr"])
        #expect(try overview(#"{"items":[]}"#).answering.isEmpty)
    }

    @Test func theSmallTileSaysItAllToVoiceOver() throws {
        let well = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"gluetun","answers":true}],"vpn":{"status":"running","up":true,"place":"Amsterdam, Netherlands"}}"#)
        #expect(well.spoken == "Services, All 2 answer, VPN up · Amsterdam, Netherlands")
        let down = try overview(#"{"items":[{"service":"radarr","answers":false},{"service":"sonarr","answers":true}]}"#)
        #expect(down.spoken == "Services, 1 of 2 answer, Radarr down")
    }

    @Test func gluetunIsTheVpnsCardNotInTheGridUnlessItHasASiteOrSaysNoVpn() throws {
        let vpn = #""vpn":{"status":"running","up":true}"#
        #expect(try overview(#"{"items":[{"service":"gluetun","answers":true}],\#(vpn)}"#).answering.isEmpty)
        // A site to open: it keeps its place in the grid.
        #expect(try overview(#"{"items":[{"service":"gluetun","answers":true,"webUrls":["http://umbrel.local:8000"]}],\#(vpn)}"#).answering.map(\.id) == ["gluetun"])
        // Its role doesn't allow the VPN's status: no card, so it stays among the others.
        #expect(try overview(#"{"items":[{"service":"gluetun","answers":true}]}"#).answering.map(\.id) == ["gluetun"])
        // Not answering: first, as any other.
        let silent = try overview(#"{"items":[{"service":"gluetun","answers":false}]}"#)
        #expect(silent.notAnswering.map(\.id) == ["gluetun"])
        #expect(silent.answering.isEmpty)
    }

    @Test func theNoteOnArrowsIsThereWhenAServiceOfTheGridHasNoSite() throws {
        let vpn = #""vpn":{"status":"running","up":true}"#
        let site = #""webUrls":["http://umbrel.local:7878"]"#
        #expect(try overview(#"{"items":[{"service":"radarr","answers":true}]}"#).missesASite)
        #expect(try !overview(#"{"items":[{"service":"radarr","answers":true,\#(site)}]}"#).missesASite)
        // Gluetun in the grid, its VPN not read: as any other. The VPN's card has no arrow to explain.
        #expect(try overview(#"{"items":[{"service":"gluetun","answers":true}]}"#).missesASite)
        #expect(try !overview(#"{"items":[{"service":"radarr","answers":true,\#(site)},{"service":"gluetun","answers":true}],\#(vpn)}"#).missesASite)
        // Not answering: it isn't in the grid.
        #expect(try !overview(#"{"items":[{"service":"radarr","answers":true,\#(site)},{"service":"sonarr","answers":false}]}"#).missesASite)
    }

    @Test func theVpnUpSaysWhereItComesOutAndThePortForwarded() throws {
        let vpn = try #require(overview(#"{"items":[],"vpn":{"status":"running","up":true,"place":"Amsterdam, Netherlands","address":"185.107.56.20","forwardedPort":51413}}"#).vpn)
        #expect(vpn.headline == "Up · Amsterdam, Netherlands")
        #expect(vpn.port == "51413")
        #expect(vpn.since == nil)
        #expect(vpn.shortLine == "VPN · Amsterdam")
        #expect(vpn.longLine == "VPN up · Amsterdam, Netherlands")
        #expect(vpn.stateLine == vpn.longLine)
    }

    @Test func theVpnDownSaysItsStatusAndSinceWhen() throws {
        let vpn = try #require(overview(#"{"items":[],"vpn":{"status":"stopped","up":false,"downSince":0}}"#).vpn)
        #expect(vpn.headline == "Down · stopped")
        #expect(vpn.since?.hasPrefix("since ") == true)
        #expect(vpn.shortLine == "VPN down")
        #expect(vpn.longLine == "VPN down · stopped")
        #expect(vpn.stateLine.hasPrefix("VPN down · stopped · since "))
    }

    @Test func theVpnLeavesOutWhatGluetunDidntSay() throws {
        let up = try #require(overview(#"{"items":[],"vpn":{"status":"running","up":true}}"#).vpn)
        #expect(up.headline == "Up · running")
        #expect(up.port == nil)
        #expect(up.shortLine == "VPN up")
        #expect(up.longLine == "VPN up")
        // A home that doesn't watch VPN down: no "since".
        let down = try #require(overview(#"{"items":[],"vpn":{"status":"crashed","up":false}}"#).vpn)
        #expect(down.since == nil)
        #expect(down.stateLine == "VPN down · crashed")
        // A home without Gluetun: no VPN.
        #expect(try overview(#"{"items":[]}"#).vpn == nil)
    }
}
