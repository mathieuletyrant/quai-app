import Foundation
import Testing
@testable import Quai

struct ReportQueueTests {
    @Test func keepsTheLatestValuePerSubject() {
        var queue = ReportQueue()
        queue.add(.quiet(true))
        queue.add(.quiet(false))
        #expect(queue.reports == [.quiet(false)])
        #expect(queue.next == .quiet(false))
    }

    @Test func aDeliveryRemovesOnlyTheValueSent() {
        var queue = ReportQueue()
        queue.add(.quiet(true))
        // The Focus ended while "quiet" was on its way: the newer value stays to be sent.
        queue.add(.quiet(false))
        queue.delivered(.quiet(true))
        #expect(queue.reports == [.quiet(false)])
        queue.delivered(.quiet(false))
        #expect(queue.next == nil)
    }

    @Test func survivesBeingWrittenAndReadBack() throws {
        var queue = ReportQueue()
        queue.add(.quiet(false))
        let data = try JSONEncoder().encode(queue)
        #expect(try JSONDecoder().decode(ReportQueue.self, from: data) == queue)
    }

    /// What an app before channels kept: a Live Activity's token, no longer a report.
    @Test func anOlderQueueItCantReadIsNotRead() {
        let older = Data(#"{"reports":[{"activityToken":{"key":"download|x","token":"abc"}}]}"#.utf8)
        #expect((try? JSONDecoder().decode(ReportQueue.self, from: older)) == nil)
    }

    @Test func refreshesLaterAndLaterWhileItFails() {
        #expect(PendingReports.refreshDelay(afterFailures: 1) == 15 * 60)
        #expect(PendingReports.refreshDelay(afterFailures: 2) == 30 * 60)
        #expect(PendingReports.refreshDelay(afterFailures: 5) == 4 * 3600)
        #expect(PendingReports.refreshDelay(afterFailures: 50) == 4 * 3600)
    }
}
