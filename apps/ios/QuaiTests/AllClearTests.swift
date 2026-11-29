import Testing
@testable import Quai

struct AllClearTests {
    private let empty = HomeChecks(fixes: 0, requests: 0, dueToday: 0, alerts: 0)

    @Test func everyReadAnsweredAndEmptyIsAllClear() {
        #expect(empty.allClear)
    }

    @Test func anythingInOneReadIsNotAllClear() {
        var withFix = empty
        withFix.fixes = 2
        var withRequest = empty
        withRequest.requests = 1
        var dueToday = empty
        dueToday.dueToday = 1
        var withAlert = empty
        withAlert.alerts = 1
        for checks in [withFix, withRequest, dueToday, withAlert] {
            #expect(!checks.allClear)
        }
    }

    @Test func aReadNotKnownIsNeverTakenForEmpty() {
        var fixesFailed = empty
        fixesFailed.fixes = nil
        var alertsUnread = empty
        alertsUnread.alerts = nil
        #expect(!fixesFailed.allClear)
        #expect(!alertsUnread.allClear)
        #expect(!HomeChecks().allClear)
    }

    @Test func thePopoverNamesEachRead() {
        #expect(HomeChecks.lines == ["No fixes", "No requests", "No alerts", "Nothing due today"])
    }
}
