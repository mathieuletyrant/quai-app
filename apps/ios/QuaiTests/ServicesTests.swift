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

    @Test func theServicesThatDontAnswerComeFirstThenTheOthersByWhatTheyDo() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"sonarr","answers":false},{"service":"qbittorrent","answers":true},{"service":"jellyfin","answers":true},{"service":"seerr","answers":true},{"service":"gluetun","answers":true}]}"#)
        #expect(services.groups.map { $0.map(\.id) } == [["sonarr"], ["radarr", "seerr"], ["qbittorrent"], ["jellyfin"], ["gluetun"]])
        #expect(try overview(#"{"items":[]}"#).groups.isEmpty)
        // All well: no group of its own for what doesn't answer.
        #expect(try overview(#"{"items":[{"service":"plex","answers":true}]}"#).groups.map { $0.map(\.id) } == [["plex"]])
    }

    @Test func aServiceThatRestartsKeepsItsPlaceAnsweringOrNot() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":false,"container":{"restartingSince":\#(Date().timeIntervalSince1970 * 1000)}},{"service":"sonarr","answers":true,"container":{}},{"service":"prowlarr","answers":false,"container":{}}]}"#)
        #expect(services.groups.map { $0.map(\.id) } == [["prowlarr"], ["radarr", "sonarr"]])
        #expect(services.items.map(\.isRestarting) == [true, false, false])
    }

    @Test func aServiceRestartsForTwoMinutesAtMostHoweverOldTheAnswerRead() throws {
        let radarr = try overview(#"{"items":[{"service":"radarr","answers":false,"container":{"restartingSince":1000000}}]}"#).items[0]
        #expect(radarr.isRestarting(at: Date(timeIntervalSince1970: 1000 + 119)))
        #expect(!radarr.isRestarting(at: Date(timeIntervalSince1970: 1000 + 120)))
        // An answer kept from another day: nothing restarts.
        #expect(!radarr.isRestarting)
    }

    @Test func restartIsOfferedOnlyForAServiceWhoseContainerWasFound() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true,"container":{}},{"service":"sonarr","answers":false,"container":{}},{"service":"seerr","answers":true}]}"#)
        #expect(services.items.map(\.canRestart) == [true, true, false])
        #expect(services.items.map(\.isRestarting) == [false, false, false])
    }

    @Test func aRowSaysUnderItsNameThatItRestartsSinceWhenItDoesntAnswerOrItsVpn() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"sonarr","answers":false},{"service":"gluetun","answers":true}],"vpn":{"status":"running","up":true,"place":"Amsterdam, Netherlands"}}"#)
        let vpn = services.vpn
        // Answering, with no more to say: nothing.
        #expect(services.items[0].rowLine(vpn: vpn, restarting: false) == nil)
        #expect(services.items[0].rowLine(vpn: vpn, restarting: true)?.text == "Restarting…")
        #expect(services.items[1].rowLine(vpn: vpn, restarting: false)?.text == "Didn't answer")
        #expect(services.items[1].rowLine(vpn: vpn, restarting: false)?.alert == true)
        // Restarting wins over not answering: it is expected not to.
        #expect(services.items[1].rowLine(vpn: vpn, restarting: true)?.alert == false)
        #expect(services.items[2].rowLine(vpn: vpn, restarting: false)?.text == "VPN up · Amsterdam, Netherlands")
        #expect(services.items[2].rowLine(vpn: vpn, restarting: false)?.alert == false)
        // A home whose Gluetun doesn't say its VPN: its row is as any other.
        #expect(services.items[2].rowLine(vpn: nil, restarting: false) == nil)
        let down = try overview(#"{"items":[{"service":"gluetun","answers":true}],"vpn":{"status":"stopped","up":false}}"#)
        #expect(down.items[0].rowLine(vpn: down.vpn, restarting: false)?.text == "VPN down · stopped")
        #expect(down.items[0].rowLine(vpn: down.vpn, restarting: false)?.alert == true)
    }

    @Test func everyServiceTheAppKnowsHasItsPlaceInTheList() {
        #expect(Set(ServiceGroups.all.joined()) == Set(Components.Schemas.Service.allCases.map(\.rawValue)))
        #expect(ServiceGroups.all.joined().count == Components.Schemas.Service.allCases.count)
    }

    @Test func theSmallTileSaysItAllToVoiceOver() throws {
        let well = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"gluetun","answers":true}],"vpn":{"status":"running","up":true,"place":"Amsterdam, Netherlands"}}"#)
        #expect(well.spoken == "Services, All 2 answer, VPN up · Amsterdam, Netherlands")
        let down = try overview(#"{"items":[{"service":"radarr","answers":false},{"service":"sonarr","answers":true}]}"#)
        #expect(down.spoken == "Services, 1 of 2 answer, Radarr down")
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
