import Foundation
import Testing
@testable import Quai

struct ReportQueueTests {
    @Test func keepsTheLatestValuePerSubjectInOrder() {
        var queue = ReportQueue()
        queue.add(.quiet(true))
        queue.add(.activityToken(key: "download|movie:tmdb:1", token: "a"))
        queue.add(.quiet(false))
        queue.add(.activityToken(key: "download|movie:tmdb:1", token: "b"))
        #expect(queue.reports == [.quiet(false), .activityToken(key: "download|movie:tmdb:1", token: "b")])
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

    @Test func dropsTheOldestTokensPastTheLimitNeverQuiet() {
        var queue = ReportQueue()
        queue.add(.quiet(true))
        for index in 0...ReportQueue.limit {
            queue.add(.activityToken(key: "activity-\(index)", token: "t"))
        }
        #expect(queue.reports.count == ReportQueue.limit)
        #expect(queue.reports.first == .quiet(true))
        #expect(!queue.reports.contains(.activityToken(key: "activity-0", token: "t")))
        #expect(queue.reports.last == .activityToken(key: "activity-\(ReportQueue.limit)", token: "t"))
    }

    @Test func survivesBeingWrittenAndReadBack() throws {
        var queue = ReportQueue()
        queue.add(.quiet(false))
        queue.add(.activityToken(key: "playback|x", token: "abc"))
        let data = try JSONEncoder().encode(queue)
        #expect(try JSONDecoder().decode(ReportQueue.self, from: data) == queue)
    }

    @Test func refreshesLaterAndLaterWhileItFails() {
        #expect(PendingReports.refreshDelay(afterFailures: 1) == 15 * 60)
        #expect(PendingReports.refreshDelay(afterFailures: 2) == 30 * 60)
        #expect(PendingReports.refreshDelay(afterFailures: 5) == 4 * 3600)
        #expect(PendingReports.refreshDelay(afterFailures: 50) == 4 * 3600)
    }
}
