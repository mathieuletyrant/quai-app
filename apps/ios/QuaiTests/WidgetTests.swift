import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

/// The Widgets (GLOSSARY: Widget): what they read, what they keep, and what each says of it.
struct WidgetTests {
    private typealias Requests = Components.Schemas.MediaRequests

    /// Its own folder: tests run side by side.
    private let kept = KeptAnswers(directory: .temporaryDirectory.appending(path: "widgets-\(UUID().uuidString)"))
    private let session = Self.session("token")
    /// Wednesday Nov 25, 2026, 11:00 in Paris.
    private let now = Date(timeIntervalSince1970: 1_795_600_800)

    private static func session(_ token: String) -> ServerSession {
        ServerSession(token: token, urls: [URL(string: "http://umbrel.local:3078")!])
    }

    private func counts(_ fixes: Int) -> WidgetCounts { WidgetCounts(fixes: fixes, requests: 0, alerts: 0) }

    private func read(_ session: ServerSession?, at date: Date? = nil, _ answer: Result<WidgetCounts, any Error>) async -> WidgetContent<WidgetCounts> {
        await WidgetReader.read(WidgetCounts.name, session: session, kept: kept, now: date ?? now) { _ in try answer.get() }
    }

    // The reading.

    @Test func theHomesAnswerShowsAndIsKept() async {
        #expect(await read(session, .success(counts(2))) == .read(counts(2), offlineSince: nil))
        let last: KeptAnswer<WidgetCounts>? = kept.answer(WidgetCounts.name, for: session)
        #expect(last?.answer == counts(2))
        #expect(last?.readAt == now)
    }

    @Test(arguments: [ConnectionError.unreachable, .homeOffline, .blockedByProxy, .server(500)])
    func aHomeThatDoesntAnswerKeepsTheLastReadingAndItsTime(error: ConnectionError) async {
        _ = await read(session, .success(counts(2)))
        let later = now.addingTimeInterval(3600)
        #expect(await read(session, at: later, .failure(error)) == .read(counts(2), offlineSince: now))
        // Still the time it was read, not the time of the last try.
        #expect(await read(session, at: later.addingTimeInterval(3600), .failure(error)) == .read(counts(2), offlineSince: now))
    }

    @Test func aHomeThatNeverAnsweredHasNothingToShow() async {
        #expect(await read(session, .failure(ConnectionError.unreachable)) == .silent)
    }

    @Test func anIPhoneNotPairedForgetsWhatWasRead() async {
        _ = await read(session, .success(counts(2)))
        #expect(await read(nil, .success(counts(3))) == .notPaired)
        #expect(await read(session, .failure(ConnectionError.unreachable)) == .silent)
    }

    @Test func anIPhoneRemovedInTheConsoleIsNotPaired() async {
        _ = await read(session, .success(counts(2)))
        #expect(await read(session, .failure(ConnectionError.removed)) == .notPaired)
        #expect(await read(session, .failure(ConnectionError.unreachable)) == .silent)
    }

    @Test func anotherPairingNeverShowsWhatTheOneBeforeRead() async {
        _ = await read(session, .success(counts(2)))
        #expect(await read(Self.session("another"), .failure(ConnectionError.unreachable)) == .silent)
    }

    @Test func aHomeTooSlowForIOSDoesntAnswer() async {
        let content: WidgetContent<WidgetCounts> = await WidgetReader.read(
            WidgetCounts.name, session: session, kept: kept, now: now, timeout: .milliseconds(20)
        ) { _ in
            try await Task.sleep(for: .seconds(30))
            return counts(1)
        }
        #expect(content == .silent)
    }

    @Test func aRequestAnsweredDoesntComeBackWhenTheHomeGoesSilent() {
        let requests = Requests.sample(now)
        kept.keep(requests, as: Requests.name, for: session, at: now)
        kept.drop(request: 1, for: session)
        let last: KeptAnswer<Requests>? = kept.answer(Requests.name, for: session)
        #expect(last?.answer.items.map(\.id) == [2, 3, 4, 5])
        #expect(last?.readAt == now)
        // Nothing kept: nothing to do.
        kept.drop(request: 1, for: Self.session("another"))
    }

    /// A Quai Home that answers a decision, and which one it was sent.
    private final class Home: ClientTransport, @unchecked Sendable {
        let status: HTTPResponse.Status
        let json: String?
        private(set) var asked: [String] = []

        init(_ status: HTTPResponse.Status, _ json: String? = nil) {
            self.status = status
            self.json = json
        }

        func send(_ request: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            asked.append("\(operationID) \(request.path ?? "")")
            return (HTTPResponse(status: status, headerFields: [.contentType: "application/json"]), json.map { HTTPBody($0) })
        }
    }

    /// Approve or Decline tapped on the first of the 5 requests kept: those left, and the Widgets read again.
    private func tap(approves: Bool, on home: Home) async -> (left: [Int]?, reloaded: [String]) {
        kept.keep(Requests.sample(now), as: Requests.name, for: session, at: now)
        var reloaded: [String] = []
        await AnswerRequestIntent.answer(1, approves: approves, session: session, kept: kept, connect: { session in
            Client(serverURL: session.urls[0], transport: home, middlewares: [QuaiErrorsMiddleware()])
        }, reload: { reloaded.append($0) })
        let last: KeptAnswer<Requests>? = kept.answer(Requests.name, for: session)
        return (last?.answer.items.map(\.id), reloaded)
    }

    @Test(arguments: [(true, "approveRequest"), (false, "declineRequest")])
    func aRequestAnsweredLeavesEveryWidget(approves: Bool, operation: String) async {
        let home = Home(.noContent)
        let after = await tap(approves: approves, on: home)
        #expect(home.asked.count == 1)
        #expect(home.asked.first?.hasPrefix("\(operation) ") == true)
        #expect(home.asked.first?.contains("/requests/1/") == true)
        #expect(after.left == [2, 3, 4, 5])
        #expect(after.reloaded == [HomeWidgetKind.requests, HomeWidgetKind.counts])
    }

    @Test func aRequestDecidedElsewhereFirstLeavesToo() async {
        let after = await tap(approves: true, on: Home(.notFound, #"{"_tag":"NotFound"}"#))
        #expect(after.left == [2, 3, 4, 5])
        #expect(after.reloaded == [HomeWidgetKind.requests, HomeWidgetKind.counts])
    }

    @Test func aRequestTheHomeCouldntAnswerStays() async {
        let after = await tap(approves: true, on: Home(.internalServerError))
        #expect(after.left == [1, 2, 3, 4, 5])
        #expect(after.reloaded == [HomeWidgetKind.requests, HomeWidgetKind.counts])
    }

    // What each says.

    @Test func aWidgetWithNoRequestSaysWhy() {
        func line(_ status: Components.Schemas.RequestsStatus) -> String? { RequestsWidgetView.line(.init(items: [], status: status)) }
        #expect(line(.ok) == "Nothing waits")
        #expect(line(.unavailable) == "Seerr didn't answer")
        #expect(line(.notConfigured) == "No Seerr")
        // Seerr silent: those it listed stay.
        #expect(RequestsWidgetView.line(.init(items: Requests.sample(now).items, status: .unavailable)) == nil)
    }

    @Test func offlineSaysTheTimeOrTheDay() {
        #expect(WidgetOffline.text(since: now, now: now) == "Offline · \(now.formatted(date: .omitted, time: .shortened))")
        let day = now.addingTimeInterval(-3 * 86_400)
        #expect(WidgetOffline.text(since: day, now: now) == "Offline · \(day.formatted(.dateTime.day().month(.abbreviated)))")
    }

    @Test func aCountSaysItsWordsWithoutItsNumber() {
        #expect(HomeCount.toFix(2).words == "to fix")
        #expect(HomeCount.requests(1).words == "request")
        #expect(HomeCount.requests(12).words == "requests")
        #expect(HomeCount.alerts(3).words == "alerts")
        #expect(HomeCount.toFix(1200).words == "to fix")
    }

    @Test func aCountOpensTheScreenThatListsIt() {
        #expect(WidgetCounts(fixes: 1, requests: 2, alerts: 3).shown.map(\.screen) == [.fixes, .requests, .alerts])
    }

    /// French has a plural for each; English, the same word.
    @Test func oneComingOrGoingHasItsOwnWord() {
        #expect(UpcomingSchedule.comingWord(1) == "coming")
        #expect(UpcomingSchedule.goingWord(2) == "going")
        let french = Bundle.main.path(forResource: "fr", ofType: "lproj").flatMap(Bundle.init(path:))
        #expect(french?.localizedString(forKey: "coming.one", value: nil, table: nil) == "arrivée")
        #expect(french?.localizedString(forKey: "going.one", value: nil, table: nil) == "départ")
    }

    // Upcoming, by the time it is drawn.

    private func upcoming(_ items: [UpcomingItem]) -> Components.Schemas.Upcoming {
        .init(timeZone: "Europe/Paris", items: items, unavailable: [], homeOutdated: false)
    }

    private func release(_ title: String, hours: Double, timed: Bool = true, kind: Components.Schemas.UpcomingKind = .releaseDay) -> UpcomingItem {
        .init(
            id: title, kind: kind, service: .sonarr, title: title, at: now.addingTimeInterval(hours * 3600).timeIntervalSince1970,
            timed: timed, earliest: false
        )
    }

    @Test func theNextReleaseIsOneStillToCome() {
        let items = [
            release("Aired", hours: -2), release("Deleted", hours: 1, kind: .plannedDeletion), release("Later", hours: 30), release("Tonight", hours: 10),
        ]
        let shown = UpcomingOnWidget(upcoming(items), now: now, readAt: now)
        #expect(shown.next?.title == "Tonight")
        #expect(shown.next.map(shown.whenAlone) == "21:00")
        // The one that aired today still counts in the list.
        #expect(shown.items.count == 4)
    }

    @Test func theLockScreenSaysTodayOrTheDay() {
        let today = release("Movie", hours: -11, timed: false), tomorrow = release("Episode", hours: 24)
        let shown = UpcomingOnWidget(upcoming([]), now: now, readAt: now)
        #expect(shown.next == nil)
        #expect(shown.whenAlone(today) == "Today")
        #expect(shown.whenShort(today) == "Wed 25")
        #expect(shown.whenAlone(tomorrow) == "Thu Nov 26")
        #expect(shown.whenShort(tomorrow) == "Thu 26")
        #expect(shown.whenShort(release("Tonight", hours: 10)) == "21:00")
    }

    @Test func aReadingOfAnotherDayLeavesOutTheDaysPast() {
        let items = [release("Yesterday", hours: -20), release("Today", hours: 2), release("Tomorrow", hours: 24)]
        let old = UpcomingOnWidget(upcoming(items), now: now, readAt: now.addingTimeInterval(-2 * 86_400))
        #expect(old.items.map(\.title) == ["Today", "Tomorrow"])
        // Read today: what the home lists as late (a removal still waiting) stays.
        #expect(UpcomingOnWidget(upcoming(items), now: now, readAt: now.addingTimeInterval(-3600)).items.count == 3)
        #expect(UpcomingOnWidget(upcoming(items), now: now, readAt: now).items.count == 3)
    }

    /// Midnight at home, wherever the iPhone is: 13 hours after 11:00.
    @Test func upcomingTurnsAtTheHomesMidnight() {
        #expect(upcoming([]).nextTurn(after: now) == now.addingTimeInterval(13 * 3600))
        #expect(counts(1).nextTurn(after: now) == nil)
    }

    /// Read in the evening, drawn again at midnight: what came out that day is no longer "today".
    @Test func onceTheDayHasTurnedYesterdaysReleasesAreOut() {
        let evening = now.addingTimeInterval(11 * 3600), midnight = now.addingTimeInterval(13 * 3600)
        let items = [release("Movie", hours: -11, timed: false), release("Tonight", hours: 10), release("Tomorrow", hours: 24)]
        #expect(UpcomingOnWidget(upcoming(items), now: evening, readAt: evening).items.count == 3)
        let turned = UpcomingOnWidget(upcoming(items), now: midnight, readAt: evening)
        #expect(turned.items.map(\.title) == ["Tomorrow"])
        #expect(turned.schedule.thisWeek(turned.items).coming == 1)
    }

    /// The rows that move up at midnight have their poster too: a Widget loads nothing when it is drawn.
    @Test func thePostersAreThoseOfBothDays() {
        let items = (0..<7).map { index in
            var item = release("\(index)", hours: index < 2 ? 1 : 24)
            item.posterUrl = "/\(index).jpg"
            return item
        }
        #expect(Set(upcoming(items).posters(readAt: now, now: now)) == Set((0..<7).map { "/\($0).jpg" }))
        #expect(counts(1).posters(readAt: now, now: now).isEmpty)
    }

    // The link a tap opens.

    @Test(arguments: NotifiedScreen.allCases) func aWidgetsLinkNamesItsScreen(screen: NotifiedScreen) {
        #expect(WidgetLink(WidgetLink(screen).url) == WidgetLink(screen))
    }

    @Test(arguments: ["quai://open/nowhere", "quai://open", "quai://share/requests", "https://open/requests", "quai://open/requests/1"])
    func anotherLinkIsNotAWidgets(link: String) throws {
        #expect(try WidgetLink(#require(URL(string: link))) == nil)
    }
}
