import Foundation
import Testing
@testable import Quai

/// Quai's share sheet (GLOSSARY: Share sheet), on plain values: what it received, who takes it, and what it shows.
struct ShareSheetTests {
    private let reel = URL(string: "https://www.instagram.com/reel/abc/")!

    private func session(key: DeviceKey?) -> ServerSession {
        ServerSession(token: "token", urls: [URL(string: "http://umbrel.local:3078")!], deviceKey: key)
    }

    private func title(_ name: String, _ state: TitleState = .requestable, tmdb: Int? = 603) -> SearchResult {
        SearchResult(kind: .movie, tmdbId: tmdb, title: name, state: state)
    }

    private func share(_ identification: IdentificationState, _ titles: [SearchResult] = [], error: String? = nil) -> Components.Schemas.Share {
        .init(
            id: "shr_1", source: "instagram.com", sharedAt: 0, identification: identification,
            candidates: titles.map { Candidate(title: $0) }, clues: .init(), error: error
        )
    }

    // What was received, and the feature that takes it.

    @Test func aLinkSharedGoesToSpotted() {
        let received = Received(links: [reel], texts: [])
        #expect(received == .link(reel))
        #expect(ShareSheetFeature(received) == .spotted(link: reel))
    }

    /// Some apps share their link written in a text.
    @Test func aLinkWrittenInATextIsReadFromIt() throws {
        let received = Received(links: [], texts: ["Watch this https://youtu.be/abc now"])
        #expect(try received == .link(#require(URL(string: "https://youtu.be/abc"))))
    }

    @Test func aLinkItselfComesBeforeOneWrittenInAText() {
        #expect(Received(links: [reel], texts: ["https://youtu.be/abc"]) == .link(reel))
    }

    /// Spotarr takes 2000 characters: a longer link is not cut into another one.
    @Test func aLinkTooLongForSpotarrIsNotTaken() throws {
        let long = try #require(URL(string: "https://x.test/" + String(repeating: "a", count: SpottedLimits.link)))
        #expect(!SpottedLimits.takes(long))
        #expect(ShareSheetFeature(.link(long)) == nil)
        #expect(SpottedLimits.takes(reel))
        #expect(try !SpottedLimits.takes(#require(URL(string: "ftp://x.test/a"))))
        // Too long to send, still a web link: its Share's page opens it.
        #expect(SpottedLimits.isWeb(long))
        #expect(try SpottedLimits.isWeb(#require(URL(string: "HTTPS://x.test/a"))))
    }

    @Test func whatHoldsNoWebLinkIsNothingForQuai() throws {
        #expect(Received(links: [], texts: []) == .nothing)
        #expect(Received(links: [], texts: ["No link here"]) == .nothing)
        #expect(try Received(links: [#require(URL(string: "file:///tmp/video.mov"))], texts: ["mailto:someone@example.com"]) == .nothing)
        #expect(ShareSheetFeature(.nothing) == nil)
    }

    // Pairing, whatever the feature.

    @Test func anIphoneThatIsNotPairedIsToldSo() {
        let pairing = ShareSheetPairing(nil)
        #expect(pairing == .notPaired)
        #expect(pairing.line == "This iPhone isn't paired. Open Quai to pair it.")
    }

    /// Its home knows no key of it: nothing it sends would be signed.
    @Test func anIphonePairedBeforeSigningIsToldToPairAgain() {
        let pairing = ShareSheetPairing(session(key: nil))
        #expect(pairing == .pairAgain)
        #expect(pairing.line == "This iPhone doesn't sign its requests. Open Quai and pair it again.")
    }

    @Test func aPairedIphoneAsksItsHome() {
        let paired = session(key: DeviceKey())
        let pairing = ShareSheetPairing(paired)
        #expect(pairing == .paired(paired))
        #expect(pairing.line == nil)
    }

    // What the sheet shows of a link sent to Spotarr.

    @Test(arguments: [IdentificationState.queued, .processing])
    func aShareSpotarrWorksOnIsIdentifying(_ identification: IdentificationState) {
        let shown = SpottedSheet(share(identification))
        #expect(shown == .identifying)
        #expect(shown.line == "Identifying")
    }

    @Test func aShareIdentifiedShowsItsTitlesTheMostLikelyFirst() {
        let titles = [title("Dune"), title("Arrival", .available, tmdb: 329_865)]
        let shown = SpottedSheet(share(.ready, titles))
        #expect(shown == .titles(titles))
        #expect(shown.line == nil)
    }

    @Test func nothingFoundOrAFailedIdentificationIsNothingSpotted() {
        #expect(SpottedSheet(share(.noMatch)) == .nothingSpotted)
        #expect(SpottedSheet(share(.ready)) == .nothingSpotted)
        #expect(SpottedSheet(share(.failed, error: "The video is private")) == .nothingSpotted)
        #expect(SpottedSheet.nothingSpotted.line == "Nothing spotted")
    }

    /// Quai Home answers not found for a link sent to a home without Spotarr; one from before Spotted has no such route.
    @Test func aHomeWithoutSpotarrIsToldSo() {
        #expect(SpottedSheet(failure: ConnectionError.gone) == .noSpotarr)
        #expect(SpottedSheet(failure: ConnectionError.server(404)) == .noSpotarr)
        #expect(SpottedSheet.noSpotarr.line == "This home has no Spotarr.")
    }

    @Test func spotarrNotAnsweringIsSaidInQuaiHomesWords() {
        let shown = SpottedSheet(failure: ConnectionError.refused("Spotarr didn't answer"))
        #expect(shown == .failed("Spotarr didn't answer"))
        #expect(shown.line == "Spotarr didn't answer")
    }

    // A followed Share whose read fails.

    @Test func aReadThatFailsKeepsTheSheetUntilFiveInARow() {
        let refused = ConnectionError.refused("Spotarr didn't answer")
        #expect(SpottedSheet(missed: 1, error: refused) == nil)
        #expect(SpottedSheet(missed: 4, error: refused) == nil)
        #expect(SpottedSheet(missed: 5, error: refused) == .failed("Spotarr didn't answer"))
    }

    /// Deleted in Spotarr while the sheet followed it.
    @Test func aShareThatIsGoneHasNothingSpotted() {
        #expect(SpottedSheet(missed: 1, error: ConnectionError.gone) == .nothingSpotted)
    }

    @Test func aHomeOutOfReachIsSaidToo() {
        #expect(SpottedSheet(failure: ConnectionError.unreachable).line == ConnectionError.unreachable.errorDescription)
    }

    // A spotted title: In library or not, and nothing else.

    @Test func aTitleInTheLibrarySaysSo() {
        #expect(SpottedSheet.offer(for: title("Arrival", .available), sharePage: nil) == .inLibrary)
    }

    @Test func aTitleNotInTheLibraryOpensInQuaiToBeAdded() throws {
        #expect(try SpottedSheet.offer(for: title("Dune"), sharePage: nil) == .add(#require(URL(string: "quai://movie/603"))))
        let series = SearchResult(kind: .series, tvdbId: 371_980, title: "Severance", state: .requestable)
        #expect(try SpottedSheet.offer(for: series, sharePage: nil) == .add(#require(URL(string: "quai://series/371980"))))
    }

    /// Spotarr knows a series by its TMDB id, a Title link by its TVDB id.
    @Test func aSeriesAsSpotarrGivesItOpensItsSharesPage() throws {
        let series = SearchResult(kind: .series, tmdbId: 95_396, title: "Severance", state: .requestable)
        let page = try #require(ShareLink.url(id: "shr_1", source: "instagram.com"))
        #expect(SpottedSheet.offer(for: series, sharePage: page) == .add(page))
    }

    @Test func aTitleNoLinkNamesHasNoButton() {
        #expect(SpottedSheet.offer(for: title("Unknown", tmdb: nil), sharePage: nil) == .nothing)
    }

    @Test func aTitlesFactsSayItsKindYearAndRating() {
        let dune = SearchResult(kind: .movie, tmdbId: 438_631, title: "Dune", year: 2021, state: .requestable, rating: 7.84)
        #expect(dune.ratedFacts == "Movie · 2021 · ★ 7.8")
        #expect(SearchResult(kind: .series, title: "Severance", state: .requestable).ratedFacts == "Series")
    }

    // The link's card.

    @Test func theLinkIsShownWithoutItsSchemeOrClosingSlash() throws {
        #expect(SpottedSheet.shown(reel) == "instagram.com/reel/abc")
        #expect(try SpottedSheet.shown(#require(URL(string: "http://youtu.be/abc?t=4"))) == "youtu.be/abc?t=4")
    }

    @Test func theSheetIsNamedByTheFeatureThatTakesTheShare() {
        #expect(ShareSheetFeature.spotted(link: reel).name == "Spotted")
    }

    // Open in Quai.

    @Test func aSharesLinkNamesItAndWhereItComesFrom() throws {
        let url = try #require(ShareLink.url(id: "shr_1", source: "instagram.com"))
        #expect(url.absoluteString == "quai://share/shr_1?source=instagram.com")
        let link = try #require(ShareLink(url))
        #expect(link.id == "shr_1")
        #expect(link.source == "instagram.com")
    }

    @Test func otherLinksAndOneThatNamesNoShareAreNotAShares() throws {
        #expect(try ShareLink(#require(URL(string: "quai://share"))) == nil)
        #expect(try ShareLink(#require(URL(string: "quai://share/"))) == nil)
        #expect(try ShareLink(#require(URL(string: "quai://movie/603"))) == nil)
        #expect(try ShareLink(#require(URL(string: "quai://share/shr_1")))?.source == "")
    }
}
