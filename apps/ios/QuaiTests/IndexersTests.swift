import Foundation
import Testing
@testable import Quai

/// Each indexer's state (GLOSSARY) on the Trackers screen and its tile.
struct IndexersTests {
    private let english = Locale(identifier: "en_US")
    /// 2026-12-01 10:00 UTC.
    private let now = Date(timeIntervalSince1970: 1_796_119_200)
    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }

    private func trackers(_ trackers: String = "", others: String? = nil) throws -> Components.Schemas.Trackers {
        let list = others.map { #","otherIndexers":[\#($0)]"# } ?? ""
        return try JSONDecoder().decode(
            Components.Schemas.Trackers.self,
            from: Data(#"{"period":"7d","trackers":[\#(trackers)]\#(list)}"#.utf8)
        )
    }

    private func ratio(_ name: String, _ extra: String = "") -> String {
        #"{"tracker":"\#(name.lowercased())","name":"\#(name)",\#(extra)"readings":[]}"#
    }

    private func other(_ id: Int, _ name: String, kind: String = "public", state: String? = "works", extra: String = "") -> String {
        let indexer = state.map { #","indexerState":{"state":"\#($0)"}"# } ?? ""
        return #"{"id":\#(id),"name":"\#(name)","kind":"\#(kind)"\#(extra)\#(indexer)}"#
    }

    private let works = #""indexerState":{"state":"works"},"#
    private let failing = #""indexerState":{"state":"failing"},"#

    private func spaces(_ text: String?) -> String? { text?.replacingOccurrences(of: "\u{202F}", with: " ") }

    @Test func theFailingOnesComeFirstThenTheRatiosThenTheOthers() throws {
        let home = try trackers(
            [ratio("Aurora", works), ratio("Lantern", failing)].joined(separator: ","),
            others: [other(3, "Nitrate"), other(1, "Harbour", state: "failing")].joined(separator: ",")
        )
        #expect(home.rows.map(\.name) == ["Lantern", "Harbour", "Aurora", "Nitrate"])
        #expect(home.ratios.map(\.name) == ["Lantern", "Aurora"])
        #expect(home.others.map(\.name) == ["Harbour", "Nitrate"])
        #expect(home.headline == "2 of 4 work")
    }

    /// SwiftUI draws a line again only when its entry differs: one read again isn't the one before.
    @Test func aLineDiffersOnceItsStateOrItsRatioDoes() throws {
        let red = try trackers(ratio("Aurora", failing), others: other(4, "Reel", state: "failing"))
        let green = try trackers(ratio("Aurora", works), others: other(4, "Reel"))
        for id in ["tracker-aurora", "indexer-4"] {
            let before = try #require(red.entry(id))
            let after = try #require(green.entry(id))
            #expect(before.id == after.id)
            #expect(before != after)
            #expect(before == red.entry(id))
        }
        let low = try trackers(ratio("Aurora", #""ratio":1,"#)).entry("tracker-aurora")
        #expect(try low != trackers(ratio("Aurora", #""ratio":2,"#)).entry("tracker-aurora"))
    }

    /// An indexer without a ratio has no tracker's card: its page shows its row while it calls for someone.
    @Test func thePageOfAnIndexerWithoutARatioOffersWhatItsStateCallsFor() throws {
        let list = [other(1, "Reel", state: "failing"), other(2, "Geek", state: "disabled"), other(3, "YTS"), other(4, "Nyaa", state: nil)]
        let home = try trackers(ratio("Aurora", failing), others: list.joined(separator: ","))
        #expect(home.entry("indexer-1")?.indexerToSettle?.name == "Reel")
        #expect(home.entry("indexer-2")?.indexerToSettle?.name == "Geek")
        #expect(home.entry("indexer-3")?.indexerToSettle == nil)
        #expect(home.entry("indexer-4")?.indexerToSettle == nil)
        // A tracker's card carries its own button.
        #expect(home.entry("tracker-aurora")?.indexerToSettle == nil)
    }

    @Test func theHeadlineLeavesTheDisabledOnesOut() throws {
        let all = [other(1, "A"), other(2, "B"), other(3, "C", state: "disabled")].joined(separator: ",")
        #expect(try trackers(others: all).headline == "All 2 work")
        #expect(try trackers(others: other(1, "A")).headline == "It works")
        #expect(try trackers(others: other(1, "A", state: "failing")).headline == "0 of 1 work")
        #expect(try trackers(others: other(1, "A", state: "disabled")).headline == nil)
    }

    /// No state shown rather than a wrong one; an older Quai Home says nothing of the indexers.
    @Test func withoutStatesNothingIsCounted() throws {
        let silent = try trackers(others: other(1, "A", state: nil))
        #expect(silent.headline == nil)
        #expect(silent.subtitle() == "Prowlarr's indexers")
        let older = try trackers(ratio("Aurora", #""disabled":true,"#))
        #expect(older.rows.count == 1)
        #expect(older.others.isEmpty)
        #expect(older.trackers[0].shownState?.isDisabled == true)
        #expect(older.subtitle() == "A reading every hour")
        #expect(try trackers().rows.isEmpty)
    }

    @Test func theSubtitleSaysTheStatesThenWhenTheRatiosWereRead() throws {
        let home = try trackers(ratio("Aurora", works + #""readAt":1796119140000,"#))
        #expect(home.subtitle(now: now, calendar: utc).hasPrefix("It works · ratios read at "))
        #expect(try trackers(others: other(1, "A")).subtitle() == "It works")
        let older = try trackers(ratio("Aurora", #""readAt":1796119140000,"#))
        #expect(older.subtitle(now: now, calendar: utc).hasPrefix("A reading every hour, last at "))
    }

    @Test func aFailingOneSaysSinceWhenAndUntilWhenWithTheDayWhenItIsAnother() {
        let hour = 3_600_000.0
        let at = now.timeIntervalSince1970 * 1000
        let today = IndexerState(state: .failing, failingSince: at - hour, leftOutUntil: at + 4 * hour)
        #expect(spaces(today.failingLine(now: now, locale: english, calendar: utc)) == "Failing since 9:00 AM")
        #expect(spaces(today.leftOutLine(now: now, locale: english, calendar: utc)) == "Left out until 2:00 PM")
        let tomorrow = IndexerState(state: .failing, leftOutUntil: at + 24 * hour)
        #expect(spaces(tomorrow.leftOutLine(now: now, locale: english, calendar: utc))?.hasPrefix("Left out until Dec 2") == true)
        #expect(tomorrow.failingLine() == nil)
        #expect(IndexerState(state: .failing).leftOutLine() == "Left out after failures")
    }

    @Test func anIndexerWithoutARatioSaysWhatItIsAndWhy() throws {
        func subtitle(_ json: String) throws -> String? { try trackers(others: json).others.first?.subtitle }
        #expect(try subtitle(other(1, "A")) == "Public")
        #expect(try subtitle(other(1, "A", state: "disabled")) == "Public · disabled")
        #expect(try subtitle(other(1, "A", kind: "semiPrivate")) == "Semi-private")
        #expect(try subtitle(other(1, "A", kind: "private", extra: #","noRatio":"notSupported""#)) == "Private · Quai can't read its ratio yet")
        #expect(try subtitle(other(1, "A", kind: "private", extra: #","noRatio":"noKey""#)) == "Private · its key isn't set")
        #expect(try subtitle(#"{"id":1,"name":"A"}"#) == nil)
        #expect(try subtitle(#"{"id":1,"name":"A","indexerState":{"state":"disabled"}}"#) == "Disabled")
    }

    @Test func onlyAHomeWithoutARatioIsToldWhereOneComesFrom() throws {
        #expect(try trackers(ratio("Aurora"), others: other(1, "A")).othersNote == nil)
        #expect(try trackers(others: other(1, "A")).othersNote != nil)
    }

    @Test func theTileSaysFailingFirstThenWhatItIs() throws {
        func indexer(_ json: String) throws -> OtherIndexer { try #require(try trackers(others: json).others.first) }
        let failing = try indexer(other(1, "A", state: "failing"))
        #expect(failing.smallTileNote == TileNote(text: "Failing", isAlert: true))
        #expect(failing.tileNote() == TileNote(text: "Left out after failures", isAlert: true))
        #expect(try indexer(other(1, "A")).tileNote() == TileNote(text: "Public", isAlert: false))
        #expect(try indexer(other(1, "A", state: "disabled")).tileNote() == TileNote(text: "Disabled", isAlert: false))
        // A tracker whose ratio shows: Failing before Not read.
        let notRead = #""notRead":{"reason":"Key refused (HTTP 403)","since":0},"#
        #expect(try trackers(ratio("Lantern", self.failing + notRead)).trackers[0].tileNote()?.text == "Failing")
    }
}
