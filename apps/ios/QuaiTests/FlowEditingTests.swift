import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing
@testable import Quai

struct FlowEditingTests {
    private func event(_ type: String, _ label: String, data: Bool = false) throws -> Components.Schemas.CatalogEvent {
        try Components.Schemas.CatalogEvent(_type: #require(Components.Schemas.EventType(rawValue: type)), subject: .media, label: label, data: data, services: [.radarr])
    }

    private func step(_ id: String, on type: String) throws -> FlowStep {
        try FlowStep(id: id, label: id, icon: "sparkles", on: #require(Components.Schemas.EventType(rawValue: type)), show: .init())
    }

    private func flow(steps: [FlowStep], name: String = "Download", builtIn: Bool = true) -> Flow {
        Flow(id: "download", name: name, builtIn: builtIn, enabled: false, color: "#FFC230", icon: "arrow.down", subject: .media, filter: .init(), steps: steps, lingerMinutes: 15)
    }

    @Test func theEditorSaysWhatAFlowIsAndWhatItFollows() throws {
        #expect(FlowEditing.kindLine(.media) == "A download flow")
        #expect(FlowEditing.followsLabel(nil) == "Movies and series")
        #expect(FlowEditing.followsLabel("movie") == "Movies only")
        #expect(FlowEditing.followsLabel("series") == "Series only")
        #expect(try FlowEditing.previewStep(of: flow(steps: [step("a", on: "media.added")])) == 0)
        #expect(try FlowEditing.previewStep(of: flow(steps: [step("a", on: "media.added"), step("b", on: "media.grabbed"), step("c", on: "media.imported")])) == 1)
    }

    private actor Home: ClientTransport {
        let original: Flow
        let pending = AsyncStream<CheckedContinuation<Void, Never>>.makeStream()

        init(_ original: Flow) { self.original = original }

        func send(_: HTTPRequest, body _: HTTPBody?, baseURL _: URL, operationID: String) async throws -> (HTTPResponse, HTTPBody?) {
            guard operationID == "listFlows" else { return (HTTPResponse(status: .notFound), nil) }
            await withCheckedContinuation { _ = pending.continuation.yield($0) }
            return try (HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]), HTTPBody(JSONEncoder().encode([original])))
        }
    }

    @MainActor @Test func anEarlierReadCannotUndoAnEdit() async throws {
        let original = try flow(steps: [step("imported", on: "media.imported"), step("ready", on: "media.available")])
        let home = Home(original)
        let url = try #require(URL(string: "http://quai"))
        let connection = Connection(session: ServerSession(token: "iphone", urls: [url]), client: Client(serverURL: url, transport: home), lastReadRoot: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
        connection.flows = [original]
        let loading = Task { await connection.loadPreferences() }
        var iterator = home.pending.stream.makeAsyncIterator()
        let pending = try #require(await iterator.next())
        var edited = original
        edited.steps.removeLast()
        connection.flows = [edited]
        pending.resume()
        await loading.value
        #expect(connection.flows == [edited])
    }

    @Test func aSavedFlowTakesItsPlaceInTheList() throws {
        let saved = try flow(steps: [step("a", on: "media.added")], name: "Renamed")
        let listed = Components.Schemas.Flow(
            id: "download", name: "Download", builtIn: true, enabled: true, color: "#FFC230", icon: "arrow.down",
            subject: .media, filter: .init(), steps: saved.steps, lingerMinutes: 15
        )
        let kept = FlowEditing.keeping(saved, in: [listed])
        #expect(kept.map(\.name) == ["Renamed"])
        var other = saved
        other.id = "anime"
        #expect(FlowEditing.keeping(other, in: kept).map(\.id) == ["download", "anime"])
    }

    @Test func aNewFlowsIdComesFromItsNameAndIsNeverTaken() {
        #expect(FlowEditing.slug("Mes Séries d'été !") == "mes-series-d-ete")
        #expect(FlowEditing.slug("  ") == "flow")
        #expect(FlowEditing.newId(for: "Anime", taken: ["download"]) == "anime")
        #expect(FlowEditing.newId(for: "Anime", taken: ["anime", "anime-2"]) == "anime-3")
    }

    @Test func aTakenIdStaysWithinTheLengthQuaiHomeAccepts() {
        // Quai Home refuses an id past 40 characters: a copy of a flow with a long name must still save.
        let long = String(repeating: "x", count: 40)
        #expect(FlowEditing.slug(long + "yz") == long)
        let second = FlowEditing.newId(for: long, taken: [long])
        #expect(second.count == 40)
        #expect(second.hasSuffix("-2"))
        let third = FlowEditing.newId(for: long, taken: [long, second])
        #expect(third.count == 40)
        #expect(third.hasSuffix("-3"))
        // A short one keeps its whole name.
        #expect(FlowEditing.newId(for: "Anime", taken: ["anime"]) == "anime-2")
    }

    @Test func aNewFlowIsItsOwnOnAndNamedFromItsBase() throws {
        let base = try flow(steps: [step("searching", on: "media.added")])
        let new = FlowEditing.newFlow(from: base, named: FlowEditing.newName(for: .media))
        #expect(new.name == "My downloads")
        #expect(new.id.isEmpty)
        #expect(!new.builtIn)
        #expect(new.enabled)
        #expect(new.steps == base.steps)
        let long = try flow(steps: [step("a", on: "media.added")], name: String(repeating: "x", count: 40))
        #expect(FlowEditing.copyName(of: long).count == 40)
        #expect(try FlowEditing.copyName(of: flow(steps: [step("a", on: "media.added")])) == "Download copy")
    }

    @Test func theBasesAreTheBuiltInFlowOfEachKind() throws {
        let builtIn = try flow(steps: [step("a", on: "media.added")])
        var custom = builtIn
        custom.id = "anime"
        custom.builtIn = false
        #expect(FlowEditing.bases(in: [custom, builtIn]).map(\.id) == ["download"])
        #expect(FlowEditing.bases(in: []).isEmpty)
    }

    @Test func aNewStepTakesAnEventNoStepUsesAndAFreeId() throws {
        let events = try [event("media.added", "Title added (Radarr, Sonarr)"), event("media.grabbed", "Release grabbed (Radarr, Sonarr)")]
        let current = try flow(steps: [step("step-2", on: "media.added")])
        let added = try #require(FlowEditing.newStep(for: current, events: events))
        #expect(added.on.rawValue == "media.grabbed")
        #expect(added.label == "Release grabbed")
        #expect(added.id == "step-3")
        let full = try flow(steps: (1...FlowEditing.maxSteps).map { try step("s\($0)", on: "media.added") })
        #expect(FlowEditing.newStep(for: full, events: events) == nil)
        #expect(FlowEditing.newStep(for: current, events: []) == nil)
    }

    @Test func importedCanEndTheFlowButCannotStartTwoSteps() throws {
        let imported = try step("imported", on: "media.imported")
        var download = try flow(steps: [step("downloading", on: "media.grabbed"), imported, step("ready", on: "media.imported")])
        #expect(FlowEditing.problem(download) == "Two steps start on the same event.")
        download.steps.removeLast()
        #expect(FlowEditing.problem(download) == nil)
        let events = try [event("media.grabbed", "Release grabbed"), event("media.imported", "Imported")]
        #expect(FlowEditing.newStep(for: download, events: events) == nil)
    }

    @Test func aFlowWithoutANameOrAStepWithoutOneCantBeSaved() throws {
        #expect(try FlowEditing.problem(flow(steps: [step("a", on: "media.added")])) == nil)
        #expect(try FlowEditing.problem(flow(steps: [step("a", on: "media.added")], name: "  ")) == "Give the flow a name.")
        var unnamed = try step("a", on: "media.added")
        unnamed.label = " "
        #expect(FlowEditing.problem(flow(steps: [unnamed])) == "Give each step a name.")
    }

    @Test func aStepMovesOnePlaceNeverPastAnEnd() throws {
        let current = try flow(steps: [step("a", on: "media.added"), step("b", on: "media.grabbed")])
        #expect(FlowEditing.moving(current, step: 0, by: 1).steps.map(\.id) == ["b", "a"])
        #expect(FlowEditing.moving(current, step: 0, by: -1).steps.map(\.id) == ["a", "b"])
        #expect(FlowEditing.moving(current, step: 1, by: 1).steps.map(\.id) == ["a", "b"])
    }

    @Test func aStepShowsOnlyWhatItsKindOfFlowCan() {
        #expect(StepShowing.offered(for: .media) == [.progress, .speed, .eta])
        #expect(StepShowing.offered(for: .playback) == [.timer])
        #expect(StepShowing.offered(for: .request).isEmpty)
        let shown = StepShowing.progress.setting(true, in: .init())
        #expect(StepShowing.progress.isOn(in: shown))
        #expect(StepShowing.progress.setting(false, in: shown).progress == nil)
    }

    @Test func theCatalogKeepsTheStepEventsOfAKind() throws {
        let catalog = try FlowCatalog(
            events: [event("media.added", "Title added (Radarr)"), event("download.progress", "Progress", data: true)],
            actions: []
        )
        #expect(catalog.stepEvents(.media).map(\._type.rawValue) == ["media.added"])
        #expect(catalog.stepEvents(.playback).isEmpty)
        #expect(try catalog.label(of: #require(Components.Schemas.EventType(rawValue: "media.added"))) == "Title added")
    }

    @Test func lengthsReadAsTheySay() {
        #expect(FlowEditing.minutes(0) == "None")
        #expect(FlowEditing.minutes(45) == "45 min")
        #expect(FlowEditing.minutes(120) == "2 h")
        #expect(FlowEditing.minutes(90) == "1 h 30 min")
        #expect(FlowEditing.minutes(1440) == "1 day")
    }
}
