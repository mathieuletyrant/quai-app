import Testing
@testable import Quai

struct HomeCountsTests {
    @Test func onlyTheCountsWithSomethingShowInTheirOrder() {
        #expect(HomeCount.of(fixes: 2, requests: 1, alerts: 1) == [.toFix(2), .requests(1), .alerts(1)])
        #expect(HomeCount.of(fixes: 0, requests: 3, alerts: 0) == [.requests(3)])
    }

    @Test func nothingNeedsYouShowsNoCount() {
        #expect(HomeCount.of(fixes: 0, requests: 0, alerts: 0).isEmpty)
    }

    @Test func eachCountSaysItsWordSingularOrPlural() {
        #expect(HomeCount.toFix(1).label == "1 to fix")
        #expect(HomeCount.toFix(12).label == "12 to fix")
        #expect(HomeCount.requests(1).label == "1 request")
        #expect(HomeCount.requests(2).label == "2 requests")
        #expect(HomeCount.alerts(1).label == "1 alert")
        #expect(HomeCount.alerts(3).label == "3 alerts")
    }
}
