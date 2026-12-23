import Foundation
import Testing
@testable import Quai

struct StorageTests {
    private func disk(_ json: String) throws -> StorageDisk {
        try JSONDecoder().decode(StorageDisk.self, from: Data(json.utf8))
    }

    /// A disk with readings at these epoch seconds (free bytes as given) and two marks.
    private func disk(
        readings: [(Double, Double)] = [(1000, 8e11), (2000, 7.9e11)],
        low: Bool = false,
        threshold: Double? = nil
    ) throws -> StorageDisk {
        let points = readings.map { #"{"at":\#($0.0 * 1000),"freeBytes":\#($0.1)}"# }.joined(separator: ",")
        let lowBelow = threshold.map { #""lowBelowBytes":\#($0),"# } ?? ""
        return try disk(#"""
        {"id":"d1","name":"Movies · Shows","holds":["movies","shows"],"freeBytes":7.9e11,"totalBytes":1.96e12,"low":\#(low),\#(lowBelow)
         "readings":[\#(points)],
         "marks":[{"id":"a","at":1500000,"kind":"arrived","service":"radarr","title":"Dune","detail":"Imported","bytes":12000000000},
                  {"id":"g","at":3000000,"kind":"gone","service":"reclaimerr","title":"Up","detail":"Deleted"}],
         "allMarks":5}
        """#)
    }

    @Test func theHomesTileFollowsTheFullestDiskReadNow() throws {
        let fullest = try disk()
        var other = fullest
        other.id = "d2"
        other.freeBytes = 1.5e12
        let read = Components.Schemas.Storage(period: ._30d, disks: [fullest, other], unavailable: [])
        #expect(read.fullestNow == .init(freeBytes: 7.9e11, totalBytes: 1.96e12))
        // A service that didn't answer: its disk is at its last reading, the tile keeps its own.
        #expect(Components.Schemas.Storage(period: ._30d, disks: [fullest], unavailable: [.radarr]).fullestNow == nil)
        #expect(Components.Schemas.Storage(period: ._30d, disks: [], unavailable: []).fullestNow == nil)
    }

    @Test func theTilesTrendIsTheFullestDisksLast7DaysAndWhatItsFreeSpaceGainedOrLost() throws {
        func week(_ readings: [(Double, Double)]) throws -> Components.Schemas.Storage {
            try .init(period: ._7d, disks: [disk(readings: readings)], unavailable: [])
        }
        let filled = try #require(try StorageTrend(week([(1000, 9.3e11), (2000, 9e11), (3000, 8.88e11)])))
        #expect(filled.points.map(\.value) == [9.3e11, 9e11, 8.88e11])
        #expect(filled.points.first?.date == Date(timeIntervalSince1970: 1000))
        #expect(filled.change == "−42 GB")
        #expect(filled.spoken == "42 GB less than 7 days ago")
        let freed = try #require(try StorageTrend(week([(1000, 8e11), (2000, 8.12e11)])))
        #expect(freed.change == "+12 GB")
        #expect(freed.spoken == "12 GB more than 7 days ago")
        // It barely moved: the curve alone.
        let flat = try #require(try StorageTrend(week([(1000, 8e11), (2000, 8.0000001e11)])))
        #expect(flat.change == nil)
        #expect(flat.spoken == nil)
        // One reading, no disk, nothing read yet: no curve.
        #expect(try StorageTrend(week([(1000, 8e11)])) == nil)
        #expect(StorageTrend(.init(period: ._7d, disks: [], unavailable: [])) == nil)
        #expect(StorageTrend(nil) == nil)
    }

    @Test func whatFillsTheDiskIsTheLibrarysMoviesItsSeriesAndWhatOnlySeeds() throws {
        let json = #"""
        [{"id":"movie:1","kind":"movie","title":"A","status":"available","sizeBytes":400000000000},
         {"id":"movie:2","kind":"movie","title":"B","status":"available","sizeBytes":212000000000},
         {"id":"movie:3","kind":"movie","title":"C","status":"wanted","sizeBytes":0},
         {"id":"series:4","kind":"series","title":"D","status":"available","sizeBytes":371000000000}]
        """#
        let library = try JSONDecoder().decode([LibraryItem].self, from: Data(json.utf8))
        let seeding = Components.Schemas.SeedingOnly(items: [], sizeBytes: 96e9, unavailable: [])
        let fills = try #require(StorageFills(library: library, seedingOnly: seeding))
        #expect(fills.parts.map(\.name) == ["Movies", "Series", "Only seeding"])
        #expect(fills.parts.map(\.size) == ["612 GB", "371 GB", "96 GB"])
        #expect(fills.spoken == "Movies 612 GB, Series 371 GB, Only seeding 96 GB")
        // The bar is the disk: each part's share of its size.
        #expect(fills.shares(of: 2e12).map { ($0 * 1000).rounded() } == [306, 186, 48])
        // Several disks, the tile's only the fullest: more than it holds, the bar is what they add up to.
        #expect(abs(fills.shares(of: 5e11).reduce(0, +) - 1) < 1e-9)

        // Nothing only seeds, or its list isn't read: movies and series.
        let libraryOnly = try #require(StorageFills(library: library, seedingOnly: nil))
        #expect(libraryOnly.parts.map(\.name) == ["Movies", "Series"])
        #expect(libraryOnly.shares(of: 2e12).count == 2)
        // Nothing on disk, no library read: nothing to tell apart.
        #expect(StorageFills(library: [library[2]], seedingOnly: seeding) == nil)
        #expect(StorageFills(library: [], seedingOnly: seeding) == nil)
        #expect(StorageFills(library: nil, seedingOnly: seeding) == nil)
    }

    @Test func aTapPicksTheNearestMarkAndTheCurveIsReadAtItsDate() throws {
        let shown = try disk()
        #expect(shown.nearestMark(to: Date(timeIntervalSince1970: 1400))?.id == "a")
        #expect(shown.nearestMark(to: Date(timeIntervalSince1970: 2900))?.id == "g")
        // At a mark: the last reading then; before the first reading there is no curve to join it to.
        #expect(shown.points.value(at: Date(timeIntervalSince1970: 2500)) == 7.9e11)
        #expect(shown.points.value(at: Date(timeIntervalSince1970: 10)) == nil)
        #expect(try disk(readings: []).points.value(at: .now) == nil)
        // The cursor stops on the nearest reading, before or after.
        #expect(shown.points.point(near: Date(timeIntervalSince1970: 1600))?.value == 7.9e11)
        #expect(shown.points.point(near: Date(timeIntervalSince1970: 1400))?.value == 8e11)
        #expect(try disk(readings: []).points.point(near: .now) == nil)
        #expect(shown.label == "MOVIES · SHOWS")
        // Taken by an import, back from what's gone; nothing when the size is unknown.
        #expect(shown.marks[0].sizeText?.hasPrefix("−") == true)
        #expect(shown.marks[1].sizeText == nil)
    }

    /// The disk low line: drawn once the curve comes within twice it, or the disk is low; never while the home doesn't watch it.
    @Test func theThresholdIsDrawnOnlyWhenTheCurveNearsIt() throws {
        #expect(try disk(threshold: 1.96e11).chartThreshold == nil)
        #expect(try disk(readings: [(1000, 4e11), (2000, 3.5e11)], threshold: 1.96e11).chartThreshold == 1.96e11)
        #expect(try disk(readings: [], low: true, threshold: 1.96e11).chartThreshold == 1.96e11)
        #expect(try disk(readings: [(1000, 1e11)]).chartThreshold == nil)
        // Drawn, the scale reaches down to it.
        let scale = ChartScale(freeBytes: [4e11, 3.5e11, 1.96e11])
        #expect(scale.curveFloor <= 196)
    }

    @Test func gigabytesWithRoundTicksAndALaneUnderTheCurve() {
        let scale = ChartScale(freeBytes: [7.86e11, 8.36e11])
        #expect(scale.unit == "GB")
        #expect(scale.label(840) == "840")
        #expect(scale.ticks.allSatisfy { $0 >= scale.curveFloor && $0 <= scale.ceiling })
        #expect(scale.ticks.count >= 3)
        #expect(scale.ticks.count <= 5)
        // Ticks are a round step apart: 20 GB here.
        let steps = zip(scale.ticks.dropFirst(), scale.ticks).map { $0 - $1 }
        #expect(steps.allSatisfy { abs($0 - 20) < 1e-6 })
        #expect(scale.floor < scale.laneBottom)
        #expect(scale.laneBottom < scale.laneMiddle)
        #expect(scale.laneMiddle < scale.laneTop)
        #expect(scale.laneTop < scale.curveFloor)
        #expect(scale.value(8.36e11) < scale.ceiling)
    }

    @Test func terabytesFromATerabyteFreeAndAFlatCurveStillHasHeight() {
        let large = ChartScale(freeBytes: [1.39e12, 1.69e12])
        #expect(large.unit == "TB")
        // As the iPhone writes it: "1.4", "1,4" in French.
        #expect(large.label(1.4) == 1.4.formatted(.number.precision(.fractionLength(0...1))))
        let flat = ChartScale(freeBytes: [5e11, 5e11])
        #expect(flat.ceiling > flat.curveFloor)
        #expect(!flat.ticks.isEmpty)
        let empty = ChartScale(freeBytes: [])
        #expect(empty.ceiling > empty.floor)
    }

    @Test func thePeriodsAsTheContractNamesThem() {
        #expect(StoragePeriod.allCases.map(\.title) == ["1W", "1M", "1Y", "All"])
        #expect(StoragePeriod.allCases.filter(\.isHourly) == [.week, .month])
        #expect(StoragePeriod.allCases.allSatisfy { $0.api?.rawValue == $0.rawValue })
    }

    /// A disk read for a few hours shows whole hours, never the same label twice; then the period's unit.
    @Test func theAxisDatesFollowTheReadingsSpan() {
        let threeHours = DateAxis(span: 3 * 3600, period: .week)
        #expect(threeHours.unit == .hour)
        #expect(threeHours.count == 1)
        #expect(DateAxis(span: 3 * 3600, period: .month).unit == .hour)
        #expect(DateAxis(span: 30 * 3600, period: .week).count == 8)
        #expect(DateAxis(span: 0, period: .week).count == 1)
        let week = DateAxis(span: 7 * 86_400, period: .week)
        #expect(week.unit == .day)
        #expect(week.count == 2)
        #expect(DateAxis(span: 30 * 86_400, period: .month).count == 8)
        let year = DateAxis(span: 365 * 86_400, period: .year)
        #expect(year.unit == .month)
        #expect(year.count == 4)
    }
}
