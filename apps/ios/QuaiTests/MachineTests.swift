import Foundation
import SwiftUI
import Testing
@testable import Quai

/// The Machine tile (GLOSSARY: Machine): what it says of the machine now, and how it draws its day.
struct MachineTests {
    private func machine(temperature: Double? = nil, network: Components.Schemas.MachineNetwork? = nil) -> Components.Schemas.Machine {
        .init(
            now: .init(cpu: 0.23, memory: .init(usedBytes: 5_100_000_000, totalBytes: 8_000_000_000), temperature: temperature, network: network),
            hours: []
        )
    }

    private func hour(
        _ hour: Double, cpu: Double = 0.2, temperature: Double? = nil, network: Components.Schemas.MachineNetwork? = nil
    ) -> Components.Schemas.MachineHour {
        .init(at: hour * 3_600_000, cpu: cpu, memory: 0.5, temperature: temperature, network: network)
    }

    @Test func itSaysTheProcessorAndTheMemoryUsedOfAll() throws {
        let reading = try #require(MachineReading(machine()))
        #expect(reading.cpuLine == Format.percent(0.23))
        #expect(reading.usedLine == Format.bytes(5_100_000_000))
        #expect(reading.totalLine == "/ \(Format.bytes(8_000_000_000))")
        #expect(abs(reading.memory - 0.6375) < 0.0001)
        #expect(reading.network == nil)
        #expect(reading.measures == [.cpu, .memory])
        #expect(reading.spoken(reading.measures) == "Machine, CPU \(reading.cpuLine), memory \(reading.usedLine) of \(Format.bytes(8_000_000_000))")
    }

    @Test func givenTheNetworkItSaysItsSpeedsToo() throws {
        let reading = try #require(MachineReading(machine(network: .init(down: 5_200_000, up: 1_100_000))))
        #expect(reading.network == MachineSpeeds(down: 5_200_000, up: 1_100_000))
        #expect(reading.measures == [.cpu, .memory, .network])
        #expect(reading.spoken(reading.measures).hasSuffix(", down \(Format.speed(5_200_000)), up \(Format.speed(1_100_000))"))
    }

    @Test func aMachineThatSaysItsTemperatureHasItToo() throws {
        let reading = try #require(MachineReading(machine(temperature: 60.4)))
        #expect(reading.measures == [.cpu, .memory, .temperature])
        #expect(reading.temperatureLine == Format.degrees(60.4))
        #expect(reading.temperatureLine.hasPrefix("60"))
        #expect(reading.temperatureLine.hasSuffix("C"))
        #expect(reading.spoken(reading.measures).hasSuffix(", temperature \(Format.degrees(60.4))"))
    }

    @Test func itSaysOnlyTheMeasuresItShowsTwoOnALine() throws {
        let reading = try #require(MachineReading(machine(temperature: 60, network: .init(down: 0, up: 0))))
        #expect(reading.measures == MachineMeasure.allCases)
        #expect(reading.spoken([.temperature]) == "Machine, temperature \(Format.degrees(60))")
        #expect(MachineTile.rows(reading.measures) == [[.cpu, .memory], [.temperature, .network]])
        #expect(MachineTile.rows([.cpu, .memory, .network]) == [[.cpu, .memory], [.network]])
        #expect(MachineTile.rows([]).isEmpty)
    }

    @MainActor @Test func theSmallTilesTemperatureIsInTheProcessorsColorBesideItsRings() throws {
        let reading = try #require(MachineReading(machine(temperature: 60)))
        func figure(_ measures: [MachineMeasure]) -> TileHeaderFigure? { MachineTile(reading: reading, measures: measures, small: true).headerFigure }
        #expect(figure(reading.measures) == TileHeaderFigure(text: Format.degrees(60), color: Palette.machine))
        #expect(figure([.memory, .temperature])?.color == Palette.machine)
        // Taken off, or alone: the tile is about it, in large.
        #expect(figure([.cpu, .memory]) == nil)
        #expect(figure([.temperature]) == nil)
    }

    @Test func theTemperaturesCurveGoesFromTwentyToAHundredDegrees() throws {
        let day = try #require(MachineDay([hour(1), hour(2, temperature: 20), hour(3, temperature: 60), hour(4, temperature: 100)]))
        #expect(day.temperature.suffix(4) == [nil, 0, 0.5, 1])
    }

    @Test func aMachineQuaiHomeCantReadHasNoTile() {
        #expect(MachineReading(.init(now: nil, hours: [])) == nil)
        // A total that isn't one draws an empty ring, not a crash.
        let none = Components.Schemas.Machine(now: .init(cpu: 0, memory: .init(usedBytes: 0, totalBytes: 0)), hours: [])
        #expect(MachineReading(none)?.memory == 0)
    }

    @Test func theShortSpeedsShareTheUnitOfTheLargerOne() {
        let megabytes = MachineSpeeds(down: 5_200_000, up: 1_100_000).short
        #expect(megabytes.unit == "MB/s")
        #expect(megabytes.down.hasPrefix("5") && megabytes.up.hasPrefix("1"))
        #expect(!megabytes.down.contains("MB"))
        #expect(MachineSpeeds(down: 2000, up: 40_000).short.unit == "kB/s")
        #expect(MachineSpeeds(down: 0, up: 1_200_000_000).short.unit == "GB/s")
        // At rest: zeros, never a word.
        let idle = MachineSpeeds(down: 0, up: 0).short
        #expect(idle.down == "0" && idle.up == "0")
    }

    @Test func theDayFillsFromItsEndAndAnHourNotKeptIsAGap() throws {
        let day = try #require(MachineDay([hour(100, cpu: 0.1), hour(102, cpu: 0.3), hour(103, cpu: 0.4)]))
        #expect(day.cpu.count == 24)
        #expect(day.cpu.suffix(4) == [0.1, nil, 0.3, 0.4])
        #expect(day.cpu.prefix(20).allSatisfy { $0 == nil })
        #expect(MachineDay([]) == nil)
        let runs = MachineCurve.runs(day.cpu)
        #expect(runs.map { $0.map(\.hour) } == [[20], [22, 23]])
        #expect(MachineCurve.runs([nil, nil]).isEmpty)
    }

    @Test func theNetworksTwoCurvesShareOneScale() throws {
        let day = try #require(MachineDay([
            hour(1), hour(2, network: .init(down: 400, up: 100)), hour(3, network: .init(down: 0, up: 200)),
        ]))
        #expect(day.down.suffix(3) == [nil, 1, 0])
        #expect(day.up.suffix(3) == [nil, 0.25, 0.5])
        // Nothing moved all day: a flat line, at the foot.
        let still = try #require(MachineDay([hour(1, network: .init(down: 0, up: 0))]))
        #expect(still.down.last == 0)
    }

    @Test func aCurveStaysInsideItsRoom() {
        let room = CGSize(width: 103, height: 50)
        #expect(MachineCurve.point(hour: 0, share: 0, of: 24, in: room) == CGPoint(x: 1.5, y: 48))
        #expect(MachineCurve.point(hour: 23, share: 1.4, of: 24, in: room) == CGPoint(x: 101.5, y: 2))
    }

    @Test func theLineClimbsEvenlyAndIsFlatAtAPeak() {
        // A steady climb is a straight line, not steps.
        #expect(MachineCurve.leans([0, 3, 6, 9]) == [3, 3, 3, 3])
        #expect(MachineCurve.leans([0, 4, 0]) == [4, 0, -4])
        #expect(MachineCurve.leans([5, 5, 8]) == [0, 0, 3])
        #expect(MachineCurve.leans([5]) == [0])
        #expect(MachineCurve.leans([]).isEmpty)
    }

    @Test func onlyAQuaiHomeThatReadsItsMachineOffersTheTile() {
        #expect(WhatsNew.home("3.56.0", has: WhatsNew.machineHome))
        #expect(!WhatsNew.home("3.55.0", has: WhatsNew.machineHome))
        #expect(!WhatsNew.home(nil, has: WhatsNew.machineHome))
        let unreadable = Components.Schemas.Machine(now: nil, hours: [])
        // Called outside `#expect`: inside, its expansion warns that the call's result is unused.
        let read: Bool = Connection.offersMachine(home: "3.56.0", machine: machine())
        let notReadYet: Bool = Connection.offersMachine(home: "3.56.0", machine: nil)
        let cannotRead: Bool = Connection.offersMachine(home: "3.56.0", machine: unreadable)
        let olderHome: Bool = Connection.offersMachine(home: "3.55.0", machine: machine())
        #expect(read)
        // A tile that would draw nothing isn't offered.
        #expect(!notReadYet)
        #expect(!cannotRead)
        #expect(!olderHome)
    }
}
