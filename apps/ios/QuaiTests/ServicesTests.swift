import Foundation
import Testing
@testable import Quai

struct ServicesTests {
    private func overview(_ json: String) throws -> Components.Schemas.ServicesOverview {
        try JSONDecoder().decode(Components.Schemas.ServicesOverview.self, from: Data(json.utf8))
    }

    private func ids(_ services: Components.Schemas.ServicesOverview) -> [[String]] { services.groups.map { $0.items.map(\.id) } }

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

    @Test func theServicesAreListedByWhatTheyDo() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"qbittorrent","answers":true},{"service":"jellyfin","answers":true},{"service":"seerr","answers":true},{"service":"gluetun","answers":true}]}"#)
        #expect(services.groups.map(\.title) == ["Library", "Downloads", "Media servers", "VPN"])
        #expect(ids(services) == [["radarr", "seerr"], ["qbittorrent"], ["jellyfin"], ["gluetun"]])
        #expect(try overview(#"{"items":[]}"#).groups.isEmpty)
    }

    @Test func aServiceThatDoesntAnswerComesFirstAndItsGroupToo() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"sonarr","answers":false},{"service":"jellyfin","answers":true},{"service":"plex","answers":false},{"service":"qbittorrent","answers":true}]}"#)
        #expect(ids(services) == [["sonarr", "radarr"], ["plex", "jellyfin"], ["qbittorrent"]])
    }

    @Test func eachInstanceOfAServiceHasItsRowUnderItsName() throws {
        let services = try overview(#"""
        {"items":[{"service":"qbittorrent","answers":true},{"service":"radarr","answers":true},
                  {"service":"qbittorrent","instance":{"id":"qbittorrent-2","name":"Seedbox"},"answers":false}]}
        """#)
        #expect(ids(services) == [["qbittorrent-2", "qbittorrent"], ["radarr"]])
        #expect(services.items.map(\.name) == ["qBittorrent", "Radarr", "Seedbox"])
        #expect(services.downloadClients == "2 clients")
        #expect(services.spoken.contains("Seedbox down"))
    }

    @Test func aServiceThatRestartsKeepsItsPlaceAnsweringOrNot() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"jellyfin","answers":false,"container":{"restartingSince":\#(Date().timeIntervalSince1970 * 1000)}}]}"#)
        #expect(ids(services) == [["radarr"], ["jellyfin"]])
        #expect(services.items.map(\.isRestarting) == [false, true])
    }

    @Test func gluetunIsInTheSummaryWhenItSaysItsVpnElseInTheList() throws {
        let vpn = #""vpn":{"status":"running","up":true}"#
        let up = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"gluetun","answers":true}],\#(vpn)}"#)
        #expect(up.summedUpVpn != nil)
        #expect(ids(up) == [["radarr"]])
        // It doesn't say its VPN, or doesn't answer: a service as any other.
        let quiet = try overview(#"{"items":[{"service":"gluetun","answers":true}]}"#)
        #expect(quiet.summedUpVpn == nil)
        #expect(ids(quiet) == [["gluetun"]])
        let silent = try overview(#"{"items":[{"service":"gluetun","answers":false}],\#(vpn)}"#)
        #expect(silent.summedUpVpn == nil)
        #expect(ids(silent) == [["gluetun"]])
    }

    @Test func theSummaryCountsWhatAnswersOrWhatDoesnt() throws {
        func summary(_ answers: [Bool]) throws -> String {
            let items = zip(["radarr", "sonarr", "seerr"], answers).map { #"{"service":"\#($0)","answers":\#($1)}"# }.joined(separator: ",")
            let summary = try overview(#"{"items":[\#(items)]}"#).summary
            return [String(summary.count), summary.caption, summary.note ?? "-", summary.alert ? "alert" : "ok"].joined(separator: "|")
        }
        #expect(try summary([true, true, true]) == "3|answer|-|ok")
        #expect(try summary([true]) == "1|answers|-|ok")
        #expect(try summary([false, true, true]) == "1|doesn't answer|2 answer|alert")
        #expect(try summary([false, false, true]) == "2|don't answer|1 answers|alert")
        #expect(try summary([false]) == "1|doesn't answer|-|alert")
    }

    @Test func theVpnsPlaceIsItsCityThenItsCountry() throws {
        func lines(_ place: String) throws -> [String?] {
            let vpn = try #require(overview(#"{"items":[],"vpn":{"status":"running","up":true\#(place)}}"#).vpn)
            return [vpn.placeLines?.city, vpn.placeLines?.country]
        }
        #expect(try lines(#","place":"Amsterdam, Netherlands""#) == ["Amsterdam", "Netherlands"])
        #expect(try lines(#","place":"Singapore""#) == ["Singapore", nil])
        #expect(try lines("") == [nil, nil])
    }

    @Test func theVpnUnfoldsOnlyUpAndWithSomethingToShow() throws {
        func unfolds(_ json: String) throws -> Bool { try #require(overview(#"{"items":[],"vpn":{\#(json)}}"#).vpn).unfolds }
        #expect(try unfolds(#""status":"running","up":true,"address":"185.107.56.20""#))
        #expect(try unfolds(#""status":"running","up":true,"forwardedPort":51413"#))
        #expect(try !unfolds(#""status":"running","up":true"#))
        #expect(try !unfolds(#""status":"stopped","up":false,"address":"185.107.56.20""#))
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

    @Test func aRowSaysUnderItsNameThatItRestartsOrSinceWhenItDoesntAnswer() throws {
        let services = try overview(#"{"items":[{"service":"radarr","answers":true},{"service":"sonarr","answers":false}]}"#)
        #expect(services.items[0].rowLine(restarting: false) == nil)
        #expect(services.items[0].rowLine(restarting: true)?.text == "Restarting…")
        #expect(services.items[1].rowLine(restarting: false)?.text == "Didn't answer")
        #expect(services.items[1].rowLine(restarting: false)?.alert == true)
        // Restarting wins over not answering: it is expected not to.
        #expect(services.items[1].rowLine(restarting: true)?.alert == false)
    }

    @Test func everyServiceTheAppKnowsHasItsPlaceInTheList() {
        let listed = ServiceGroup.all.flatMap(\.services)
        #expect(Set(listed) == Set(Components.Schemas.Service.allCases.map(\.rawValue)))
        #expect(listed.count == Components.Schemas.Service.allCases.count)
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
