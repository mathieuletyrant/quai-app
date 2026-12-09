import Foundation
import Testing
@testable import Quai

/// The Library's search, orders, filters and A to Z index, worked out on the iPhone.
struct LibraryQueryTests {
    private func items(_ json: String) throws -> [LibraryItem] {
        try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
    }

    /// As Quai Home lists them: newest first.
    private func library() throws -> [LibraryItem] {
        try items(#"""
        [
          {"id":"movie:3","kind":"movie","title":"Été 85","year":2020,"status":"available","addedAt":300,"sizeBytes":4000000000},
          {"id":"series:2","kind":"series","title":"The Bear","year":2022,"status":"available","addedAt":200,"sizeBytes":9000000000,"episodes":{"have":6,"total":8}},
          {"id":"movie:1","kind":"movie","title":"28 Jours plus tard","year":2002,"status":"wanted","addedAt":100,"sizeBytes":0},
          {"id":"movie:4","kind":"movie","title":"Amélie","status":"available","addedAt":100,"sizeBytes":9000000000}
        ]
        """#)
    }

    @Test func sortsNewestByTitleByYearOrBySize() throws {
        let titles = try library()
        #expect(LibrarySort.recent.sorted(titles).map(\.id) == ["movie:3", "series:2", "movie:1", "movie:4"])
        // "The Bear" sorts as "Bear"; a digit before the letters; "Été" with the Es.
        #expect(LibrarySort.title.sorted(titles).map(\.id) == ["movie:1", "movie:4", "series:2", "movie:3"])
        // Without a year: last.
        #expect(LibrarySort.year.sorted(titles).map(\.id) == ["series:2", "movie:3", "movie:1", "movie:4"])
        // A tie keeps Quai Home's order, the newest first.
        #expect(LibrarySort.size.sorted(titles).map(\.id) == ["series:2", "movie:4", "movie:3", "movie:1"])
    }

    @Test func searchesTheTitleAnyCaseOrAccentAndTheYear() throws {
        let titles = try library()
        #expect(titles.filter { $0.matches("ete") }.map(\.id) == ["movie:3"])
        #expect(titles.filter { $0.matches("BEAR") }.map(\.id) == ["series:2"])
        #expect(titles.filter { $0.matches("2002") }.map(\.id) == ["movie:1"])
        #expect(titles.filter { $0.matches("  ") }.count == 4)
        #expect(titles.filter { $0.matches("dune") }.isEmpty)
    }

    @Test func filtersWhatIsOnDiskDownloadingOrWanted() throws {
        let titles = try library()
        #expect(titles.filter(LibraryFilter.onDisk.includes).map(\.id) == ["movie:3", "series:2", "movie:4"])
        #expect(titles.filter(LibraryFilter.wanted.includes).map(\.id) == ["movie:1"])
        #expect(titles.filter(LibraryFilter.downloading.includes).isEmpty)
        #expect(titles.filter(LibraryFilter.all.includes).count == 4)
    }

    @Test func indexesTheLettersTitlesStartWith() throws {
        let titles = try library()
        #expect(titles.map(\.indexLetter) == ["E", "B", "#", "A"])
        #expect(LibraryIndex.letters(of: titles) == ["#", "A", "B", "E"])
        let sorted = LibrarySort.title.sorted(titles)
        #expect(LibraryIndex.firstTitle(for: "B", in: sorted) == "series:2")
        #expect(LibraryIndex.firstTitle(for: "Z", in: sorted) == nil)
        #expect(LibraryIndex.letters(of: []).isEmpty)
    }

    @Test func aTitleThatIsOnlyAnArticleKeepsIt() throws {
        let one = try items(#"[{"id":"movie:9","kind":"movie","title":"The","status":"available","sizeBytes":1}]"#)
        #expect(one[0].sortTitle == "The")
    }

    @Test func saysTheRuntimeInHoursAndMinutes() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","status":"available","sizeBytes":1,"runtimeMinutes":96},
          {"id":"movie:2","kind":"movie","title":"B","status":"available","sizeBytes":1,"runtimeMinutes":45},
          {"id":"movie:3","kind":"movie","title":"C","status":"available","sizeBytes":1,"runtimeMinutes":0},
          {"id":"movie:4","kind":"movie","title":"D","status":"available","sizeBytes":1}
        ]
        """#)
        #expect(titles.map(\.runtimeLabel) == ["1h 36m", "45m", nil, nil])
    }

    @Test func theCardSaysWhereATitleStands() throws {
        let titles = try items(#"""
        [
          {"id":"movie:1","kind":"movie","title":"A","status":"available","sizeBytes":1},
          {"id":"series:2","kind":"series","title":"B","status":"available","sizeBytes":1,"episodes":{"have":8,"total":10}},
          {"id":"series:3","kind":"series","title":"C","status":"available","sizeBytes":1,"episodes":{"have":8,"total":8}},
          {"id":"movie:4","kind":"movie","title":"D","status":"downloading","progress":0.42,"sizeBytes":0},
          {"id":"movie:5","kind":"movie","title":"E","status":"wanted","sizeBytes":0},
          {"id":"movie:6","kind":"movie","title":"F","status":"notAvailable","sizeBytes":0},
          {"id":"movie:7","kind":"movie","title":"G","status":"notMonitored","sizeBytes":0}
        ]
        """#)
        #expect(titles.map(\.statusPill.text) == [
            "Complete", "8 of 10", "Complete", Format.percent(0.42), "Wanted", "Not out yet", "Not monitored",
        ])
    }
}
