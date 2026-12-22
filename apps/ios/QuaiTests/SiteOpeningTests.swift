import Foundation
import Testing
@testable import Quai

@MainActor
struct SiteOpeningTests {
    @Test func aServiceShortcutShowsItIsOpeningNotTheTrailer() {
        let trailer = TitleShortcut.trailer {}
        let service = TitleShortcut.service("Radarr", opening: true) {}
        #expect(!trailer.opening)
        #expect(service.opening)
    }

    @Test func noAddressAnsweringEndsTheWaitWithoutOpening() async {
        let opening = SiteOpening()
        var opened = false
        await opening.open("radarr", finding: { nil }, open: { _ in opened = true })
        #expect(!opened)
        #expect(!opening.isOpening("radarr"))
    }

    @Test func aSecondTapDoesNothingWhileTheSiteOpens() async throws {
        let opening = SiteOpening()
        let site = try #require(URL(string: "https://radarr.example.com"))
        var searches = 0
        var opened: [URL] = []
        let (started, start) = AsyncStream<Void>.makeStream()
        var continuation: CheckedContinuation<URL?, Never>?
        let task = Task {
            await opening.open("radarr", finding: {
                searches += 1
                start.yield()
                return await withCheckedContinuation { continuation = $0 }
            }, open: { opened.append($0) })
        }
        var iterator = started.makeAsyncIterator()
        _ = await iterator.next()
        let waiting = try #require(continuation)
        #expect(opening.isOpening("radarr"))

        await opening.open("radarr", finding: {
            searches += 1
            return nil
        }, open: { opened.append($0) })
        #expect(searches == 1)
        #expect(opened.isEmpty)

        waiting.resume(returning: site)
        await task.value
        #expect(opened == [site])
        #expect(!opening.isOpening("radarr"))
    }
}
