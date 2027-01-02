import Foundation
import SwiftUI
import Testing
@testable import Quai

struct JournalTests {
    @Test func decodesAPageOfTheJournal() throws {
        let json = #"{"entries":[{"id":"0001795150800000-c000001","at":1795150800000,"level":"warn","source":"radarr","kind":"alert.raised","text":"Radarr isn't answering: No answer for 5 minutes"}],"more":true,"kept":"home"}"#
        let page = try JSONDecoder().decode(Components.Schemas.JournalPage.self, from: Data(json.utf8))
        #expect(page.more)
        #expect(page.entries[0].date == Date(timeIntervalSince1970: 1_795_150_800))
        #expect(ServiceLook.name(page.entries[0].source.rawValue) == "Radarr")
    }

    @Test func anEntrysIconSaysWhatHappened() {
        #expect(JournalLook.icon(kind: "media.grabbed") == "arrow.down.to.line")
        #expect(JournalLook.icon(kind: "media.available") == "play.fill")
        #expect(JournalLook.icon(kind: "library.edit") == "pencil")
        #expect(JournalLook.icon(kind: "library.edit.failed") == "pencil")
        // A kind without its own icon takes its family's; one Quai doesn't know yet, a plain circle.
        #expect(JournalLook.icon(kind: "library.delete") == "trash")
        #expect(JournalLook.icon(kind: "fix.keep") == "wrench.adjustable")
        #expect(JournalLook.icon(kind: "playback.started") == "play.tv")
        #expect(JournalLook.icon(kind: "something.new") == "circle")
        #expect(JournalLook.icon(kind: "") == "circle")
    }

    @Test func onlyAFixOrAProblemIsColored() {
        func entry(_ kind: String, _ level: Components.Schemas.JournalLevel = .info) -> JournalEntry {
            JournalEntry(id: kind, at: 0, level: level, source: .radarr, kind: kind, text: kind)
        }
        #expect(JournalLook.tone(entry("media.grabbed")) == .plain)
        #expect(JournalLook.tone(entry("fix.found")) == .fix)
        #expect(JournalLook.tone(entry("media.importBlocked")) == .fix)
        #expect(JournalLook.tone(entry("alert.raised", .warn)) == .problem)
        #expect(JournalLook.tone(entry("service.unavailable", .error)) == .problem)
        // An alert over is good news: plain.
        #expect(JournalLook.tone(entry("alert.over")) == .plain)
    }

    @Test func decodesAnEntrysMetadataInOrder() throws {
        let json = #"{"id":"a","at":1795150800000,"level":"info","source":"radarr","kind":"media.grabbed","text":"Radarr grabbed a release of Dune","metadata":[{"label":"Indexer","value":"C411 (Prowlarr)"},{"label":"Quality","value":"Bluray-1080p"}]}"#
        let entry = try JSONDecoder().decode(JournalEntry.self, from: Data(json.utf8))
        #expect(entry.metadata?.map(\.label) == ["Indexer", "Quality"])
        #expect(entry.metadata?.first?.value == "C411 (Prowlarr)")
        let bare = #"{"id":"b","at":1795150800000,"level":"info","source":"radarr","kind":"media.grabbed","text":"Radarr grabbed a release of Dune"}"#
        #expect(try JSONDecoder().decode(JournalEntry.self, from: Data(bare.utf8)).metadata == nil)
    }

    @Test func decodesTheLinesQuaiHomeWritesNoneFromOneThatDoesNot() throws {
        let json = #"{"id":"a","at":0,"level":"warn","source":"sonarr","kind":"alert.raised","text":"Sonarr reports a problem: No answer","headline":"Reports a problem","subline":"No answer"}"#
        let entry = try JSONDecoder().decode(JournalEntry.self, from: Data(json.utf8))
        #expect(entry.headline == "Reports a problem")
        #expect(entry.subline == "No answer")
        let before = #"{"id":"b","at":0,"level":"warn","source":"sonarr","kind":"alert.raised","text":"Sonarr reports a problem: No answer"}"#
        let sentence = try JSONDecoder().decode(JournalEntry.self, from: Data(before.utf8))
        #expect(sentence.headline == nil)
        #expect(sentence.subline == nil)
    }

    @Test func theDetailsEndWithTheIPhoneUnlessTheLinesNameIt() {
        func details(headline: String?, text: String = "", deviceName: String?) -> [String] {
            JournalEntry(id: "a", at: 0, level: .info, source: .radarr, kind: "library.edit", text: text, headline: headline, deviceName: deviceName, metadata: [.init(label: "Folder", value: "/movies")])
                .details.map { "\($0.label): \($0.value)" }
        }
        #expect(details(headline: "Dune", deviceName: "My iPhone") == ["Folder: /movies", "iPhone: My iPhone"])
        #expect(details(headline: "My iPhone", deviceName: "My iPhone") == ["Folder: /movies"])
        #expect(details(headline: "Dune", deviceName: nil) == ["Folder: /movies"])
        // Written before the headlines: its sentence is what is shown.
        #expect(details(headline: nil, text: "Edited Dune", deviceName: "My iPhone") == ["Folder: /movies", "iPhone: My iPhone"])
        #expect(details(headline: nil, text: "Deleted Dune from My iPhone", deviceName: "My iPhone") == ["Folder: /movies"])
    }

    /// A headline longer than its line reads whole while its entry is folded: unfolding adds only the details.
    @MainActor @Test func aLongHeadlineIsWholeFoldedAsUnfolded() {
        func height(_ headline: String, unfolded: Bool = false) -> CGFloat {
            let entry = JournalEntry(id: "a", at: 0, level: .info, source: .jellyfin, kind: "playback.stopped", text: "", headline: headline, subline: "Stopped")
            let row = JournalRow(entry: entry, unfolded: unfolded)
            return UIHostingController(rootView: row).sizeThatFits(in: CGSize(width: 300, height: 5000)).height
        }
        let long = "Harbor Lights and the Lantern Keepers · S03E06"
        #expect(height(long) > height("Stick · S02E09"))
        #expect(height(long) == height(long, unfolded: true))
        // One that fits stays on its line.
        #expect(height("Stick · S02E09") == height("Stick · S02E09", unfolded: true))
    }

    @Test func groupsTheLinesByDayNewestFirst() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "Europe/Paris"))
        let now = Date(timeIntervalSince1970: 1_795_150_800) // Fri Nov 20, 2026, 06:00 in Paris
        let hour = 3_600_000.0
        let entries = [0.0, 2, 10, 20, 60].map { hoursAgo in
            JournalEntry(
                id: "\(hoursAgo)",
                at: now.timeIntervalSince1970 * 1000 - hoursAgo * hour,
                level: .info,
                source: .sonarr,
                kind: "media.imported",
                text: "Sonarr imported a title"
            )
        }
        let days = JournalDay.days(entries, now: now, calendar: calendar)
        #expect(days.map(\.entries.count) == [2, 2, 1])
        // Each day keeps its entries in the journal's order.
        #expect(days.map { $0.entries.map(\.id) } == [["0.0", "2.0"], ["10.0", "20.0"], ["60.0"]])
        #expect(days.prefix(2).map(\.title) == ["Today", "Yesterday"])
    }
}

struct DiskReadingTests {
    @Test func readsHowFullTheDiskIs() throws {
        let json = #"{"freeBytes":300000000000,"totalBytes":2000000000000}"#
        let disk = try DiskReading(JSONDecoder().decode(Components.Schemas.DiskSpace.self, from: Data(json.utf8)))
        #expect(disk.usedShare == 0.85)
    }
}

struct AlertTests {
    @Test func decodesTheAlertsGoingOn() throws {
        let json = #"{"items":[{"id":"diskLow:disk:low","kind":"diskLow","title":"The media disk is running low","detail":"80 GB free (4%)","since":1795150800000}],"enabled":["serviceDown","diskLow"]}"#
        let alerts = try JSONDecoder().decode(Components.Schemas.ActiveAlerts.self, from: Data(json.utf8))
        #expect(alerts.items.map(\.kind) == [.diskLow])
        #expect(alerts.enabled == [.serviceDown, .diskLow])
        #expect(AlertKind.allCases.count == 6)
    }

    @Test func namesWhatEachNotificationIsAbout() {
        #expect(FixKind.plannedDeletion.services == ["reclaimerr", "maintainerr"])
        // Gone isn't told for Maintainerr: only what Reclaimerr deleted.
        #expect(GoneKind.plannedDeletion.services == ["reclaimerr"])
        #expect(FixKind.plannedDeletion.label == "Planned deletion")
        #expect(GoneKind.seedCleanup.services == ["cleanuparr"])
    }
}

struct ServiceLookTests {
    @Test func namesTheServicesAndAnyService() {
        #expect(ServiceLook.names(["radarr", "sonarr"]) == "Radarr, Sonarr")
        #expect(ServiceLook.names([]) == "Any service")
        #expect(ServiceLook.name("home") == "Quai Home")
        // An instance after the first: its number, its service's look.
        #expect(ServiceLook.name("qbittorrent-2") == "qBittorrent 2")
        #expect(ServiceLook.symbol("qbittorrent-2") == ServiceLook.symbol("qbittorrent"))
        #expect(ServiceLook.color("qbittorrent-2") == ServiceLook.color("qbittorrent"))
        #expect(ServiceLook.name("some-thing") == "some-thing")
    }
}

struct NotificationRowsTests {
    @Test func offersOnlyWhatCanHappen() {
        let home = ["radarr", "prowlarr", "cleanuparr"]
        let alerts = NotificationRows.alerts(home: home)
        #expect(alerts.map(\.kind) == [.serviceDown, .diskLow, .arrHealth, .noWebhook])
        #expect(alerts.map(\.services) == [[], ["radarr"], ["radarr", "prowlarr"], ["radarr"]])
        // No webhook: Radarr's or Sonarr's; not on offer from a Quai Home that says nothing of it.
        #expect(NotificationRows.alerts(home: ["sonarr", "seerr"]).map(\.kind) == [.serviceDown, .diskLow, .arrHealth, .noWebhook])
        #expect(NotificationRows.alerts(home: home, settings: .standard).map(\.kind).contains(.noWebhook))
        var before = Components.Schemas.AlertSettings.standard
        before.noWebhook = nil
        #expect(NotificationRows.alerts(home: home, settings: before).map(\.kind) == [.serviceDown, .diskLow, .arrHealth])
        // qBittorrent reached: Not connectable is on offer.
        #expect(NotificationRows.alerts(home: ["qbittorrent"]).map(\.kind) == [.serviceDown, .notConnectable])
        // Transmission is a download client too.
        #expect(NotificationRows.alerts(home: ["transmission"]).map(\.services) == [[], ["transmission"]])
        #expect(NotificationRows.alerts(home: ["deluge"]).map(\.kind) == [.serviceDown, .notConnectable])
        // Gluetun reached: VPN down is on offer; without it, it can't happen.
        #expect(NotificationRows.alerts(home: ["qbittorrent", "gluetun"]).map(\.kind) == [.serviceDown, .notConnectable, .vpnDown])
        #expect(NotificationRows.alerts(home: ["gluetun"]).map(\.services) == [[], ["gluetun"]])
        // rTorrent doesn't say whether peers reach it: Not connectable isn't on offer.
        #expect(NotificationRows.alerts(home: ["rtorrent"]).map(\.kind) == [.serviceDown])
        // SABnzbd and NZBGet have no peer to be reached by.
        #expect(NotificationRows.alerts(home: ["sabnzbd", "nzbget"]).map(\.kind) == [.serviceDown])
        #expect(NotificationRows.gone(home: home).map(\.kind) == [.stuckRemoval, .seedCleanup])
        // Prowlarr reached: the ratio fixes are on offer.
        #expect(NotificationRows.fixes(home: home).map(\.kind) == [.importBlocked, .stuckRemoval, .noSource, .notMonitored, .lowRatio, .ratioBack])
        #expect(!NotificationRows.fixes(home: ["radarr"]).map(\.kind).contains(.lowRatio))
    }

    @Test func offersTodaysReleasesWithRadarrOrSonarr() {
        #expect(NotificationRows.todaysReleases(home: ["radarr", "sonarr", "plex"], version: "3.50.0") == ["radarr", "sonarr"])
        #expect(NotificationRows.todaysReleases(home: ["sonarr"], version: "dev") == ["sonarr"])
        #expect(NotificationRows.todaysReleases(home: ["plex"], version: "3.50.0") == nil)
        #expect(NotificationRows.todaysReleases(home: ["radarr"], version: "3.49.0") == nil)
        #expect(NotificationRows.todaysReleases(home: ["radarr"], version: nil) == nil)
    }

    @Test(arguments: ["00:00", "09:00", "18:05", "23:59"])
    func aTimeOfDayComesBackFromItsPickerAsItWas(time: String) {
        #expect(TodaysReleases.time(of: TodaysReleases.date(at: time)) == time)
    }

    @Test(arguments: ["", "9", "24:00", "12:60", "soon"])
    func aTimeItCantReadIsTheStandardOne(time: String) {
        #expect(TodaysReleases.time(of: TodaysReleases.date(at: time)) == "09:00")
    }

    /// Settings' rows for Alerts, To fix and Upcoming say how many notify, among those that can.
    @Test func countsWhatNotifiesPerPage() {
        let services = ["radarr", "reclaimerr", "cleanuparr"]
        let preferences = Components.Schemas.DevicePreferences(notifiedAlerts: [.serviceDown, .arrHealth], gone: [.stuckRemoval])
        // As arrays: a tuple isn't Equatable, and #expect compares Equatable values.
        let count = { (page: NotificationPage, preferences: Components.Schemas.DevicePreferences, home: Components.Schemas.AlertSettings?) -> [Int] in
            let counted = NotificationRows.count(page, preferences: preferences, services: services, alerts: home)
            return [counted.on, counted.of]
        }
        #expect(count(.alerts, preferences, .standard) == [2, 4])
        // A Quai Home from before No webhook never raises it: out of the count.
        var before = Components.Schemas.AlertSettings.standard
        before.noWebhook = nil
        #expect(count(.alerts, preferences, before) == [2, 3])
        // A kind the home doesn't watch can't notify: out of the count.
        #expect(count(.alerts, preferences, Components.Schemas.AlertSettings.standard.watching(.arrHealth, false)) == [1, 3])
        #expect(count(.upcoming, preferences, nil) == [1, 3])
        // Today's releases: one more, from the Quai Home that has it, on once it has its time.
        let upcoming = { (preferences: Components.Schemas.DevicePreferences) -> [Int] in
            let counted = NotificationRows.count(.upcoming, preferences: preferences, services: services, homeVersion: "3.50.0")
            return [counted.on, counted.of]
        }
        #expect(upcoming(preferences) == [1, 4])
        var notified = preferences
        notified.todaysReleasesAt = "09:00"
        #expect(upcoming(notified) == [2, 4])
        // Nothing chosen: a planned deletion, an import blocked and a stuck removal.
        #expect(count(.toFix, preferences, nil) == [3, 5])
        var chosen = preferences
        chosen.fixes = []
        #expect(count(.toFix, chosen, nil) == [0, 5])
        // Nothing chosen for alerts: every kind.
        #expect(count(.alerts, .init(), nil) == [4, 4])
        // A fix the home doesn't watch can't notify either.
        let fixes = Components.Schemas.FixSettings.standard.watching(.importBlocked, false)
        let fixCount = NotificationRows.count(.toFix, preferences: preferences, services: services, fixes: fixes)
        #expect(fixCount.on == 2 && fixCount.of == 4)
        #expect(NotificationRows.summary((2, 3)) == "2 of 3")
        #expect(NotificationRows.summary((0, 5)) == "None")
    }

    /// Spotted: its page only in a home with Spotarr, on until this iPhone turns it off.
    @Test func spottedIsOnAtFirstInAHomeWithSpotarr() {
        #expect(NotificationRows.pages(home: ["radarr", "sonarr"], version: "3.64.0") == [.alerts, .toFix, .upcoming])
        #expect(NotificationRows.pages(home: ["radarr", "spotarr"], version: "3.64.0") == [.alerts, .toFix, .upcoming, .spotted])
        // The services not read yet: every page.
        #expect(NotificationRows.pages(home: nil, version: "3.64.0") == NotificationPage.allCases)
        #expect(NotificationRows.spotted(home: ["spotarr"]) == ["spotarr"])
        #expect(NotificationRows.spotted(home: ["radarr"]) == nil)
        let count = { (preferences: Components.Schemas.DevicePreferences, services: [String]) -> [Int] in
            let counted = NotificationRows.count(.spotted, preferences: preferences, services: services)
            return [counted.on, counted.of]
        }
        #expect(count(.init(), ["spotarr"]) == [1, 1])
        #expect(count(.init(spotted: true), ["spotarr"]) == [1, 1])
        #expect(count(.init(spotted: false), ["spotarr"]) == [0, 1])
        #expect(count(.init(), ["radarr"]) == [0, 0])
        #expect(Components.Schemas.DevicePreferences().notifiesSpotted)
        #expect(!Components.Schemas.DevicePreferences(spotted: false).notifiesSpotted)
    }

    /// Freeleech: its page only with Prowlarr and a Quai Home that notifies it, on until this iPhone turns it off.
    @Test func freeleechIsOnAtFirstInAHomeWithProwlarr() {
        #expect(NotificationRows.pages(home: ["prowlarr"], version: "3.64.0") == [.alerts, .toFix, .upcoming, .trackers])
        #expect(NotificationRows.pages(home: ["prowlarr"], version: "3.63.0") == [.alerts, .toFix, .upcoming])
        #expect(NotificationRows.pages(home: ["prowlarr"], version: nil) == [.alerts, .toFix, .upcoming])
        #expect(NotificationRows.freeleech(home: ["radarr", "prowlarr"], version: "3.64.0") == ["prowlarr"])
        #expect(NotificationRows.freeleech(home: ["radarr"], version: "3.64.0") == nil)
        let count = { (preferences: Components.Schemas.DevicePreferences, services: [String]) -> [Int] in
            let counted = NotificationRows.count(.trackers, preferences: preferences, services: services, homeVersion: "3.64.0")
            return [counted.on, counted.of]
        }
        #expect(count(.init(), ["prowlarr"]) == [1, 1])
        #expect(count(.init(freeleech: true), ["prowlarr"]) == [1, 1])
        #expect(count(.init(freeleech: false), ["prowlarr"]) == [0, 1])
        #expect(count(.init(), ["radarr"]) == [0, 0])
    }

    /// This iPhone's alert switch: greyed and off while the home doesn't watch the kind, its
    /// choice kept for when it does again.
    @Test func anAlertTheHomeDoesntWatchCantNotify() {
        let home = Components.Schemas.AlertSettings.standard.watching(.diskLow, false)
        let wanted: [AlertKind] = [.serviceDown, .diskLow]
        let notifies = { (kind: AlertKind, home: Components.Schemas.AlertSettings?) -> [Bool] in
            let state = NotificationRows.notifies(kind, wanted: wanted, home: home)
            return [state.isOn, state.enabled]
        }
        #expect(notifies(.diskLow, home) == [false, false])
        #expect(notifies(.diskLow, .standard) == [true, true])
        #expect(notifies(.arrHealth, home) == [false, true])
        // The home's settings not read yet: as watched.
        #expect(notifies(.diskLow, nil) == [true, true])
    }

    /// The same for a fix: greyed while the home doesn't watch its kind.
    @Test func aFixTheHomeDoesntWatchCantNotify() {
        let home = Components.Schemas.FixSettings.standard.watching(.noSource, false)
        #expect(home.watched == [.importBlocked, .plannedDeletion, .stuckRemoval, .notMonitored, .lowRatio, .ratioBack])
        #expect(home.watching(.noSource, true) == .standard)
        let state = NotificationRows.notifies(FixKind.noSource, wanted: [.noSource], home: home)
        #expect(!state.isOn && !state.enabled)
        let watched = NotificationRows.notifies(FixKind.importBlocked, wanted: [.noSource], home: home)
        #expect(!watched.isOn && watched.enabled)
    }

    @Test func aChoiceKeepsTheKindsOrder() {
        #expect(NotificationRows.choosing(AlertKind.serviceDown, true, in: [.arrHealth]) == [.serviceDown, .arrHealth])
        #expect(NotificationRows.choosing(FixKind.importBlocked, false, in: [.plannedDeletion, .importBlocked]) == [.plannedDeletion])
    }

    @Test func eachKindHasOneName() {
        #expect(AlertKind.allCases.map(\.label) == ["Service down", "Disk low", "*arr health", "Not connectable", "VPN down", "No webhook"])
        #expect(FixKind.plannedDeletion.label == GoneKind.plannedDeletion.label)
        #expect(GoneKind.seedCleanup.label == "Seed cleanup")
    }

    @Test func offersEverythingWhileTheServicesAreUnknown() {
        #expect(NotificationRows.alerts(home: nil).count == AlertKind.allCases.count)
        #expect(NotificationRows.gone(home: nil).count == GoneKind.allCases.count)
        #expect(NotificationRows.gone(home: []).isEmpty)
    }
}

/// The journal read again, the older pages already shown under it.
@MainActor
struct JournalReadAgainTests {
    private func page(_ ids: ClosedRange<Int>, more: Bool = true) -> Components.Schemas.JournalPage {
        .init(entries: entries(ids), more: more, kept: .home)
    }

    /// Newest first, as the journal comes.
    private func entries(_ ids: ClosedRange<Int>) -> [JournalEntry] {
        ids.reversed().map { JournalEntry(id: "\($0)", at: Double($0), level: .info, source: .radarr, kind: "media.grabbed", text: "") }
    }

    @Test func readAgainTheOlderPagesStay() {
        let shown = Connection.refreshed(entries(1...100), hasMore: false, with: page(63...102))
        #expect(shown.entries.map(\.id) == entries(1...102).map(\.id))
        #expect(!shown.hasMore)
    }

    @Test func aPageThatDoesntReachThemStartsAnew() {
        let shown = Connection.refreshed(entries(1...50), hasMore: false, with: page(161...200))
        #expect(shown.entries.map(\.id) == entries(161...200).map(\.id))
        #expect(shown.hasMore)
        #expect(Connection.refreshed([], hasMore: false, with: page(1...3, more: false)).entries.count == 3)
    }
}
