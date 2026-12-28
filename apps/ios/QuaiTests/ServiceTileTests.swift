import Foundation
import Testing
import UIKit
@testable import Quai

struct ServiceTileTests {
    private typealias Figure = Components.Schemas.ServiceFigure
    private typealias Line = ServiceTileReading.Line

    private func state(_ service: Components.Schemas.Service, answers: Bool = true, since: Double? = nil, figures: [Figure]? = nil) -> ServiceState {
        .init(service: service, answers: answers, figures: figures, notAnsweringSince: since)
    }

    @Test func itsFigureWhatItCountsAndTwoLines() {
        let reading = ServiceTileReading(
            state(.radarr, figures: [
                .init(what: "movies", count: 12_480), .init(what: "wanted", count: 1112),
                .init(what: "size", bytes: 4_200_000_000_000), .init(what: "episodes", count: 3),
            ]),
            vpn: nil
        )
        #expect(reading.figure == 12_480.formatted())
        #expect(!reading.worded && !reading.alert)
        #expect(reading.caption == "movies")
        // Two lines at most, the next figures in order.
        #expect(reading.lines == [Line(label: "Wanted", value: 1112.formatted()), Line(label: "Size", value: Format.bytes(4_200_000_000_000))])
    }

    @Test func aDownloadClientsOpensTransfersAndAnyOthersServices() {
        for client in [Components.Schemas.Service.qbittorrent, .transmission, .deluge, .rtorrent, .sabnzbd, .nzbget] {
            #expect(MenuScreen.opened(byTileOf: state(client), listsTorrents: true) == .transfers)
        }
        #expect(MenuScreen.opened(byTileOf: state(.qbittorrent, answers: false), listsTorrents: true) == .transfers)
        #expect(MenuScreen.opened(byTileOf: state(.radarr), listsTorrents: true) == .services)
        #expect(MenuScreen.opened(byTileOf: state(.gluetun), listsTorrents: true) == .services)
        // A Quai Home from before the torrents' list.
        #expect(MenuScreen.opened(byTileOf: state(.qbittorrent), listsTorrents: false) == .services)
    }

    @Test func theScreensMenuListsWhatTheHomeHas() {
        #expect(MenuScreen.offered(opensTransfers: true, offersSpotted: true) == [.upcoming, .transfers, .storage, .trackers, .services, .spotted])
        #expect(MenuScreen.offered(opensTransfers: false, offersSpotted: false) == [.upcoming, .storage, .trackers, .services])
    }

    @Test func everyScreenOfTheMenuHasItsSymbol() {
        for screen in MenuScreen.allCases {
            #expect(UIImage(systemName: screen.systemImage) != nil, "\(screen)")
        }
    }

    @Test func oneOfSomethingIsSaidInTheSingular() {
        #expect(ServiceTileReading(state(.radarr, figures: [.init(what: "movies", count: 1)]), vpn: nil).caption == "movie")
        #expect(ServiceTileReading(state(.radarr, figures: [.init(what: "movies", count: 0)]), vpn: nil).caption == "movies")
        // Short enough to stand beside its figure: the service's name says of what.
        #expect(ServiceTileReading(state(.seerr, figures: [.init(what: "toAnswer", count: 2)]), vpn: nil).caption == "to answer")
    }

    @Test func aLargeCountIsShortenedAndAMomentIsATimeTodayADateAnotherDay() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let now = Date(timeIntervalSince1970: 1_797_000_000)
        #expect(ServiceTileReading.value(of: .init(what: "episodes", count: 99_999)) == 99_999.formatted())
        #expect(ServiceTileReading.value(of: .init(what: "episodes", count: 128_000)) == 128_000.formatted(.number.notation(.compactName)))
        let later = now.addingTimeInterval(600)
        #expect(ServiceTileReading.value(of: .init(what: "nextRun", at: later.timeIntervalSince1970 * 1000), now: now, calendar: calendar)
            == later.formatted(date: .omitted, time: .shortened))
        let nextWeek = now.addingTimeInterval(5 * 86_400)
        #expect(ServiceTileReading.value(of: .init(what: "next", at: nextWeek.timeIntervalSince1970 * 1000), now: now, calendar: calendar)
            == nextWeek.formatted(.dateTime.month(.abbreviated).day()))
        // A figure that carries nothing has no value.
        #expect(ServiceTileReading.value(of: .init(what: "next")) == nil)
    }

    @Test func aFigureTheAppHasNoWordsForIsSkippedAndTheNextOneIsTheFigure() {
        let reading = ServiceTileReading(
            state(.radarr, figures: [.init(what: "somethingNew", count: 4), .init(what: "movies", count: 2), .init(what: "next")]),
            vpn: nil
        )
        #expect(reading.figure == "2" && reading.caption == "movies" && reading.lines.isEmpty)
    }

    @Test func aServiceThatSaysNothingOfItselfIsUpAndOneThatDoesNotAnswerIsDown() {
        let up = ServiceTileReading(state(.silo), vpn: nil)
        #expect(up.figure == "Up" && up.worded && !up.alert && up.lines.isEmpty)
        #expect(ServiceTileReading(state(.silo, figures: []), vpn: nil) == up)
        // Down, its figures from before are not shown.
        let down = ServiceTileReading(state(.radarr, answers: false, figures: [.init(what: "movies", count: 2)]), vpn: nil)
        #expect(down.figure == "Down" && down.alert && down.lines.isEmpty && down.caption == "no answer")
        let since = ServiceTileReading(state(.radarr, answers: false, since: 1_797_000_000_000), vpn: nil)
        #expect(since.caption.hasPrefix("since "))
    }

    @Test func gluetunShowsItsVpnUpWhereItComesOutDownItsStatus() {
        let up = ServiceTileReading(
            state(.gluetun),
            vpn: .init(status: "running", up: true, place: "Amsterdam, Netherlands", address: "185.107.56.20", forwardedPort: 51_413)
        )
        #expect(up.figure == "Amsterdam, Netherlands" && up.worded && !up.alert && up.caption == "VPN up")
        #expect(up.lines == [Line(label: "Address", value: "185.107.56.20"), Line(label: "Port", value: "51413")])
        // No port forwarded: one line less. No place said: "Up".
        let bare = ServiceTileReading(state(.gluetun), vpn: .init(status: "running", up: true))
        #expect(bare.figure == "Up" && bare.lines.isEmpty)
        let down = ServiceTileReading(state(.gluetun), vpn: .init(status: "stopped", up: false, address: "1.2.3.4"))
        #expect(down.figure == "Down" && down.alert && down.caption == "stopped" && down.lines.isEmpty)
        // Gluetun that didn't say its VPN: as any service without figures.
        #expect(ServiceTileReading(state(.gluetun), vpn: nil).figure == "Up")
    }

    @Test func itsVersionShortAndTheLaterOneFirst() {
        #expect(ServiceState.short("6.0.4.10291") == "6.0.4")
        #expect(ServiceState.short("10.11") == "10.11")
        var radarr = state(.radarr)
        #expect(radarr.shownVersion == nil)
        radarr.version = "6.0.4.10291"
        #expect(radarr.shownVersion?.text == "6.0.4" && radarr.shownVersion?.isNew == false)
        radarr.newVersion = "6.1.0.10330"
        #expect(radarr.shownVersion?.text == "6.1.0" && radarr.shownVersion?.isNew == true)
    }
}
