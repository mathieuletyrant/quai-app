import Foundation
import Testing
import UIKit
@testable import Quai

private func novelty(_ id: String, needsHome: String? = nil) -> Novelty {
    Novelty(id: id, systemImage: "star", title: id, line: id, needsHome: needsHome)
}

private func ids(_ novelties: [Novelty]) -> [String] { novelties.map(\.id) }

/// What it tells: the rules, on a list of their own.
struct WhatsNewTests {
    private let six = WhatsNew(novelties: ["f", "e", "d", "c", "b", "a"].map { novelty($0) })

    @Test func anUpdateTellsWhatWasntSeen() {
        #expect(ids(six.unseen(homeVersion: "3.41.0", seen: ["a", "b", "c"])) == ["f", "e", "d"])
    }

    @Test func oneNoveltyComesWithTheOneBefore() {
        #expect(ids(six.unseen(homeVersion: "3.41.0", seen: ["a", "b", "c", "d", "e"])) == ["f", "e"])
        // Nothing before it: alone.
        #expect(ids(WhatsNew(novelties: [novelty("a")]).unseen(homeVersion: "3.41.0", seen: [])) == ["a"])
    }

    /// Quai Home updated after the app: what it unlocks may be older than what was seen already.
    @Test func aNoveltyUnlockedLateComesWithTheOneBeforeIt() {
        #expect(ids(six.unseen(homeVersion: "3.41.0", seen: ["a", "b", "c", "d", "f"])) == ["e", "d"])
        #expect(ids(six.unseen(homeVersion: "3.41.0", seen: ["b", "c", "d", "e", "f"])) == ["a"])
    }

    @Test func anUpdateWithOnlyFixesTellsNothing() {
        #expect(six.unseen(homeVersion: "3.41.0", seen: ["a", "b", "c", "d", "e", "f"]).isEmpty)
        #expect(WhatsNew(novelties: []).unseen(homeVersion: "3.41.0", seen: []).isEmpty)
    }

    @Test func severalVersionsSkippedTellTheLatestFour() {
        #expect(ids(six.unseen(homeVersion: "3.41.0", seen: [])) == ["f", "e", "d", "c"])
    }

    @Test func settingsOpensTheLatestFourSeenOrNot() {
        #expect(ids(six.latest(homeVersion: nil)) == ["f", "e", "d", "c"])
        #expect(WhatsNew(novelties: []).latest(homeVersion: nil).isEmpty)
    }

    @Test(arguments: [
        ("3.40.9", false), ("3.9.0", false), ("2.99.99", false),
        ("3.41.0", true), ("v3.41.0", true), ("3.41.1", true), ("3.100.0", true), ("4.0.0", true),
        // A build that isn't a release has everything; a Quai Home that didn't answer promises nothing.
        ("dev", true), (nil, false),
    ] as [(String?, Bool)])
    func aNoveltyWaitsForTheQuaiHomeThatHasIt(version: String?, told: Bool) {
        let whatsNew = WhatsNew(novelties: [novelty("home", needsHome: "3.41.0"), novelty("app")])
        #expect(ids(whatsNew.latest(homeVersion: version)) == (told ? ["home", "app"] : ["app"]))
    }

    /// What the app ships: each item told once, with an icon iOS has and a release it can compare.
    @Test func theShippedNoveltiesAreWellFormed() {
        let novelties = WhatsNew.current.novelties
        #expect(Set(ids(novelties)).count == novelties.count)
        for novelty in novelties {
            #expect(UIImage(systemName: novelty.systemImage) != nil, "\(novelty.systemImage) is no SF Symbol")
            #expect(!novelty.title.isEmpty && !novelty.line.isEmpty)
            if let needed = novelty.needsHome { #expect(needed.wholeMatch(of: /\d+\.\d+\.\d+/) != nil, "\(needed) is no release") }
        }
    }
}

/// When it opens by itself, from one launch to the next.
@MainActor
final class WhatsNewOpeningTests {
    private let suite = "WhatsNewOpeningTests.\(UUID().uuidString)"
    private let seen: SeenNovelties

    init() throws {
        seen = try SeenNovelties(defaults: #require(UserDefaults(suiteName: suite)))
    }

    deinit { UserDefaults.standard.removePersistentDomain(forName: suite) }

    /// A launch of the app with these novelties, on an iPhone that keeps what it has seen.
    private func launch(_ novelties: [Novelty], isPaired: Bool = true, home: String? = "3.41.0") async -> WhatsNewOpening {
        let opening = WhatsNewOpening(WhatsNew(novelties: novelties), seen: seen)
        await opening.launched(isPaired: isPaired) { home }
        return opening
    }

    private func close(_ opening: WhatsNewOpening) {
        opening.isShown = false
        opening.closed()
    }

    @Test func aFirstInstallIsToldNothingUntilAnUpdate() async {
        #expect(await !launch([novelty("a")], isPaired: false).isShown)
        // Paired since.
        #expect(await !launch([novelty("a")]).isShown)
        let updated = await launch([novelty("b"), novelty("a")])
        #expect(updated.isShown)
        #expect(ids(updated.shown) == ["b", "a"])
    }

    @Test func aFirstInstallIsNotToldLaterWhatItsQuaiHomeLacked() async {
        let novelties = [novelty("a", needsHome: "3.41.0")]
        #expect(await !launch(novelties, isPaired: false).isShown)
        #expect(await !launch(novelties).isShown)
    }

    /// Paired, but no list kept: an app from before What's new.
    @Test func theUpdateThatBringsWhatsNewTellsIt() async {
        #expect(await launch([novelty("a")]).isShown)
    }

    @Test func closedItIsToldOnce() async {
        await close(launch([novelty("a")]))
        #expect(await !launch([novelty("a")]).isShown)
    }

    @Test func whatALongAbsenceSkippedDoesntComeBack() async {
        let novelties = ["f", "e", "d", "c", "b", "a"].map { novelty($0) }
        await close(launch(novelties))
        #expect(seen.ids == ["a", "b", "c", "d", "e", "f"])
        #expect(await !launch(novelties).isShown)
    }

    @Test func aNoveltyIsToldOnceQuaiHomeHasIt() async {
        let novelties = [novelty("b", needsHome: "3.41.0"), novelty("a")]
        let before = await launch(novelties, home: "3.40.1")
        #expect(ids(before.shown) == ["a"])
        close(before)
        #expect(await !launch(novelties, home: "3.40.1").isShown)
        #expect(await ids(launch(novelties, home: "3.41.0").shown) == ["b", "a"])
    }

    @Test func aQuaiHomeThatDoesntAnswerLeavesItForTheNextLaunch() async {
        #expect(await !launch([novelty("a")], home: nil).isShown)
        #expect(await launch([novelty("a")]).isShown)
    }

    @Test func aQuaiHomeThatAnswersLateLeavesItForTheNextLaunch() async {
        let opening = WhatsNewOpening(WhatsNew(novelties: [novelty("a")]), seen: seen, patience: .zero)
        await opening.launched(isPaired: true) {
            try? await Task.sleep(for: .milliseconds(5))
            return "3.41.0"
        }
        #expect(!opening.isShown)
        #expect(await launch([novelty("a")]).isShown)
    }

    @Test func aLaunchThatOpensSomethingElseLeavesItForTheNextOne() async {
        let opening = WhatsNewOpening(WhatsNew(novelties: [novelty("a")]), seen: seen)
        // The link comes while Quai Home is asked its version.
        await opening.launched(isPaired: true) {
            opening.giveWay()
            return "3.41.0"
        }
        #expect(!opening.isShown)
        #expect(await launch([novelty("a")]).isShown)
    }

    @Test func somethingElseOpenedOverItClosesItUnseen() async {
        let opening = await launch([novelty("a")])
        opening.giveWay()
        opening.closed()
        #expect(!opening.isShown)
        #expect(await launch([novelty("a")]).isShown)
    }

    /// Disconnected at the update: pairing again isn't interrupted, the next launch tells it.
    @Test func pairingAgainComesFirst() async {
        seen.add([novelty("a")])
        let novelties = [novelty("b"), novelty("a")]
        #expect(await !launch(novelties, isPaired: false).isShown)
        #expect(await launch(novelties).isShown)
    }

    /// Any notification tapped counts, the ones that open no screen too.
    @Test func everyTappedNotificationIsCounted() {
        let taps = NotificationTaps()
        taps.didTap(open: nil)
        taps.didTap(open: "fixes")
        #expect(taps.count == 2)
    }

    /// The screen a notification names, the last one tapped; a name from a newer Quai Home opens none.
    @Test func aTappedNotificationOpensTheScreenItNames() {
        let taps = NotificationTaps()
        taps.didTap(open: nil)
        #expect(taps.opened == nil)
        taps.didTap(open: "fixes")
        #expect(taps.opened == .fixes)
        taps.didTap(open: "upcoming")
        #expect(taps.opened == .upcoming)
        taps.didTap(open: "trackers")
        #expect(taps.opened == .trackers)
        taps.didTap(open: "upcoming")
        taps.didTap(open: "somewhere")
        #expect(taps.opened == .upcoming)
    }

    /// The same screen named twice, as a Widget tapped again does, brings the Home tab each time.
    @Test func eachTapThatOpensSomethingBringsTheHome() {
        let taps = NotificationTaps()
        taps.didTap(open: "requests")
        taps.didTap(open: "requests")
        #expect(taps.toHome == 2)
        taps.didTap(open: NotifiedShare.opens, share: NotifiedShare(id: "shr_1", source: "instagram.com"))
        #expect(taps.toHome == 3)
        // One that names nothing leaves the tab.
        taps.didTap(open: nil)
        taps.didTap(open: "somewhere")
        #expect(taps.toHome == 3)
    }

    /// Spotted's notification names its Share, the last one tapped; no other notification names one.
    @Test func aTappedSpottedNotificationKeepsItsShare() {
        #expect(NotifiedShare(open: "fixes", id: "shr_1", source: "instagram.com") == nil)
        #expect(NotifiedShare(open: "share", id: nil, source: "instagram.com") == nil)
        #expect(NotifiedShare(open: "share", id: "", source: nil) == nil)
        #expect(NotifiedShare(open: "share", id: "shr_1", source: nil)?.source == "")
        let taps = NotificationTaps()
        taps.didTap(open: NotifiedShare.opens, share: NotifiedShare(id: "shr_1", source: "instagram.com"))
        #expect(taps.share?.id == "shr_1")
        #expect(taps.share?.source == "instagram.com")
        // It names no screen of the Home's.
        #expect(taps.opened == nil)
        // A screen named next takes its place: it would be pushed under the Share's page.
        taps.didTap(open: "fixes")
        #expect(taps.share == nil)
        #expect(taps.opened == .fixes)
        taps.didTap(open: "share", share: NotifiedShare(open: "share", id: "shr_2", source: "tiktok.com"))
        #expect(taps.share?.id == "shr_2")
        // The screen the tap before named is let go: it would be pushed under the Share's page.
        #expect(taps.opened == nil)
        #expect(taps.count == 3)
    }
}
