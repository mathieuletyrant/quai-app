import Foundation
import Testing
@testable import Quai

/// The answers of a Quai Home from before today's releases became a notification.
struct RetiredFlowsTests {
    private let download = ##"{"id":"download","name":"Download","builtIn":true,"enabled":true,"subject":"media","color":"#FFC230","icon":"arrow.down","filter":{},"steps":[{"id":"added","label":"Added","icon":"arrow.down","on":"media.added","show":{}}],"lingerMinutes":5}"##
    private let today = ##"{"id":"today","name":"Today's releases","builtIn":true,"enabled":true,"subject":"day","color":"#4FC3F7","icon":"calendar","filter":{"startsAt":"18:00"},"steps":[{"id":"today","label":"Today","icon":"calendar","on":"releases.today","show":{"list":true}}],"endOn":"releases.dayOver","lingerMinutes":15}"##

    private func activity(_ key: String, content: String = "") -> String {
        ##"{"attributes":{"key":"\##(key)","flowId":"f","title":"T","color":"#FFC230","icon":"arrow.down","steps":[{"id":"a","label":"A","icon":"arrow.down"}]},"content":{"step":0,"tone":"active"\##(content)}}"##
    }

    private func read<Entry: Decodable>(_ entries: String...) throws -> [Entry] {
        let data = Data("[\(entries.joined(separator: ","))]".utf8)
        return try JSONDecoder().decode([Entry].self, from: RetiredFlowsMiddleware.withoutDays(data))
    }

    @Test func aFlowOfADayIsTakenOutTheOthersStay() throws {
        let flows: [Flow] = try read(download, today)
        #expect(flows.map(\.id) == ["download"])
    }

    @Test func soAreItsEventsAndItsActivity() throws {
        let events: [Components.Schemas.CatalogEvent] = try read(
            #"{"type":"media.added","subject":"media","label":"Added","data":false,"services":["radarr"]}"#,
            #"{"type":"releases.dayOver","subject":"day","label":"Midnight","data":false,"services":["quai"]}"#
        )
        #expect(events.map(\._type) == [.media_added])
        let activities: [RunningActivity] = try read(
            activity("today|day:2026-11-20", content: #","items":[{"title":"Severance","state":"done"}],"here":1,"total":1"#),
            activity("download|movie:tmdb:1")
        )
        #expect(activities.map(\.attributes.key) == ["download|movie:tmdb:1"])
    }

    @Test func anAnswerWithoutAnyIsLeftAsItCame() {
        for answer in ["[\(download)]", "[]", #"{"_tag":"NotFound"}"#, "not JSON", ""] {
            #expect(RetiredFlowsMiddleware.withoutDays(Data(answer.utf8)) == Data(answer.utf8))
        }
    }
}
