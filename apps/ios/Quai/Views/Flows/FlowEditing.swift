import Foundation

typealias Flow = Components.Schemas.Flow
typealias FlowStep = Components.Schemas.FlowStep

extension Components.Schemas.FlowFilter {
    /// The viewers a playback flow follows (GLOSSARY: Viewer); none chosen is everyone.
    var followedViewers: Components.Schemas.FollowedViewers { viewers ?? .everyone }

    /// The players a playback flow follows (GLOSSARY: Player); none is every player.
    var followedPlayers: [String] { players ?? [] }

    /// One player followed or no longer, the others as they were; the last one taken off is every player again.
    func following(player name: String, _ followed: Bool) -> Self {
        var next = self
        let kept = followedPlayers.filter { $0 != name } + (followed ? [name] : [])
        next.players = kept.isEmpty ? nil : kept
        return next
    }
}

/// The events and buttons a flow is built from, as Quai Home lists them.
struct FlowCatalog: Sendable {
    let events: [Components.Schemas.CatalogEvent]
    let actions: [Components.Schemas.CatalogAction]

    /// The events that start a step in a flow of this kind (not the data ones: progress, a pause).
    func stepEvents(_ subject: Components.Schemas.FlowSubject) -> [Components.Schemas.CatalogEvent] {
        events.filter { !$0.data && $0.subject == subject }
    }

    /// The buttons a step of a flow of this kind can offer.
    func stepActions(_ subject: Components.Schemas.FlowSubject) -> [Components.Schemas.CatalogAction] {
        actions.filter { $0.subject == subject }
    }

    /// An event as the editor lists it: its name, without the services in brackets.
    func label(of type: Components.Schemas.EventType) -> String {
        events.first(where: { $0._type == type }).map { FlowEditing.eventName($0.label) } ?? type.rawValue
    }
}

/// What a step can show on the Live Activity, as the editor offers it.
enum StepShowing: String, CaseIterable, Sendable {
    case progress, speed, eta, timer, since

    var label: String {
        switch self {
        case .progress: String(localized: "Progress")
        case .speed: String(localized: "Speed")
        case .eta: String(localized: "Time left")
        case .timer: String(localized: "Countdown to end")
        case .since: String(localized: "Time since")
        }
    }

    /// What a step of this kind of flow can show: Quai Home keeps nothing else (`stepShows`).
    static func offered(for subject: Components.Schemas.FlowSubject) -> [Self] {
        switch subject {
        case .media: [.progress, .speed, .eta]
        case .playback: [.timer]
        case .request: []
        }
    }

    func isOn(in show: Components.Schemas.StepShow) -> Bool {
        switch self {
        case .progress: show.progress ?? false
        case .speed: show.speed ?? false
        case .eta: show.eta ?? false
        case .timer: show.timer ?? false
        case .since: show.since ?? false
        }
    }

    func setting(_ on: Bool, in show: Components.Schemas.StepShow) -> Components.Schemas.StepShow {
        var next = show
        let value: Bool? = on ? true : nil
        switch self {
        case .progress: next.progress = value
        case .speed: next.speed = value
        case .eta: next.eta = value
        case .timer: next.timer = value
        case .since: next.since = value
        }
        return next
    }
}

/// The rules of the flow editor that need no screen: names, new flows and steps, what can be saved.
enum FlowEditing {
    /// The colours a flow can take: saved with it and sent to the iPhone, so hex.
    static let palette = ["#FFC230", "#FF8A3D", "#FF6B5B", "#B57EDC", "#8B8CF8", "#4FC3F7", "#6FD3C2"]

    /// The SF Symbols a flow or a step can use.
    static let icons = [
        "arrow.down", "magnifyingglass", "tray.and.arrow.down.fill", "checkmark", "play.fill", "pause.fill",
        "stop.fill", "exclamationmark.triangle.fill", "captions.bubble.fill", "film", "tv", "sparkles",
        "bell.fill", "clock.fill", "star.fill", "server.rack", "person.fill.questionmark", "xmark", "calendar",
    ]

    static let maxSteps = 6
    static let maxName = 40
    /// The longest id Quai Home accepts.
    static let maxId = 40
    static let maxLabel = 24

    static func subjectLabel(_ subject: Components.Schemas.FlowSubject) -> String {
        switch subject {
        case .media: String(localized: "Downloads")
        case .playback: String(localized: "Playback")
        case .request: String(localized: "Requests")
        }
    }

    /// "Release grabbed": an event's label without the services in brackets.
    static func eventName(_ label: String) -> String {
        label.replacingOccurrences(of: #" \(.*\)$"#, with: "", options: .regularExpression)
    }

    /// A new flow's id, from its name: lowercase letters, digits and dashes.
    static func slug(_ name: String) -> String {
        let folded = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).lowercased()
        let dashed = folded.replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
        let trimmed = String(dashed.trimmingCharacters(in: CharacterSet(charactersIn: "-")).prefix(maxId))
        return trimmed.isEmpty ? "flow" : trimmed
    }

    /// An id not taken yet: the slug, else the slug and a number, the slug cut to leave it room.
    static func newId(for name: String, taken: Set<String>) -> String {
        let base = slug(name)
        guard taken.contains(base) else { return base }
        func numbered(_ number: Int) -> String {
            let suffix = "-\(number)"
            return String(base.prefix(maxId - suffix.count)) + suffix
        }
        var number = 2
        while taken.contains(numbered(number)) { number += 1 }
        return numbered(number)
    }

    /// A new flow made from another (the built-in one of its kind, or the one duplicated): its
    /// own flow, on, with its id given when saved.
    static func newFlow(from base: Flow, named name: String) -> Flow {
        var flow = base
        flow.id = ""
        flow.name = String(name.prefix(maxName))
        flow.builtIn = false
        flow.enabled = true
        return flow
    }

    /// The flows a new one can start from: the built-in one of each kind, else the first of that
    /// kind this iPhone has (it may have deleted the built-in one).
    static func bases(in flows: [Flow]) -> [Flow] {
        Components.Schemas.FlowSubject.allCases.compactMap { subject in
            flows.first { $0.builtIn && $0.subject == subject } ?? flows.first { $0.subject == subject }
        }
    }

    /// A flow Quai ships (`builtInFlows`): one this iPhone deleted comes back by its reset.
    struct BuiltIn: Hashable, Sendable {
        let subject: Components.Schemas.FlowSubject
        let id: String
    }

    static let builtIns = [
        BuiltIn(subject: .media, id: "download"),
        BuiltIn(subject: .playback, id: "playback"),
        BuiltIn(subject: .request, id: "request"),
    ]

    /// The built-in flows this iPhone deleted, to add back as Quai ships them.
    static func deletedBuiltIns(in flows: [Flow]) -> [BuiltIn] {
        builtIns.filter { builtIn in !flows.contains { $0.id == builtIn.id } }
    }

    /// "A download flow": what a flow is, under its name in the editor.
    static func kindLine(_ subject: Components.Schemas.FlowSubject) -> String {
        switch subject {
        case .media: String(localized: "A download flow")
        case .playback: String(localized: "A playback flow")
        case .request: String(localized: "A request flow")
        }
    }

    /// What a download flow can follow, by the filter's raw value, as its Follows row says it.
    static let follows: [(mediaType: String, label: String)] = [
        ("any", String(localized: "Movies and series")),
        ("movie", String(localized: "Movies only")),
        ("series", String(localized: "Series only")),
    ]

    /// "Movies only": what a download flow follows; absent, movies and series.
    static func followsLabel(_ mediaType: String?) -> String {
        follows.first { $0.mediaType == (mediaType ?? "any") }?.label ?? follows[0].label
    }

    /// The step the editor's preview shows: the second, a Live Activity under way, else the only one.
    static func previewStep(of flow: Flow) -> Int {
        min(1, flow.steps.count - 1)
    }

    /// The flows as Connection keeps them, with one just saved: in its place, or added at the end.
    static func keeping(_ flow: Flow, in flows: [Flow]) -> [Flow] {
        guard let index = flows.firstIndex(where: { $0.id == flow.id }) else { return flows + [flow] }
        var next = flows
        next[index] = flow
        return next
    }

    /// "My downloads": a new flow's name, before its user gives it one.
    static func newName(for subject: Components.Schemas.FlowSubject) -> String {
        switch subject {
        case .media: String(localized: "My downloads")
        case .playback: String(localized: "My playback")
        case .request: String(localized: "My requests")
        }
    }

    /// "Download copy", within the name's length.
    static func copyName(of flow: Flow) -> String {
        String(String(localized: "\(flow.name) copy").prefix(maxName))
    }

    /// A step added at the end: the first event of this kind no step uses yet, an id not taken.
    static func newStep(for flow: Flow, events: [Components.Schemas.CatalogEvent]) -> FlowStep? {
        guard flow.steps.count < maxSteps,
              let event = events.first(where: { event in !flow.steps.contains { $0.on == event._type } })
        else { return nil }
        var number = flow.steps.count + 1
        while flow.steps.contains(where: { $0.id == "step-\(number)" }) {
            number += 1
        }
        return FlowStep(id: "step-\(number)", label: String(eventName(event.label).prefix(maxLabel)), icon: "sparkles", on: event._type, show: .init())
    }

    /// The players a playback flow can follow, as Quai Home lists them, then those it follows that no
    /// media server lists any more, so each can still be taken off.
    static func offeredPlayers(_ listed: [Components.Schemas.Player]?, followed: [String]) -> [String] {
        let names = listed?.map(\.name) ?? []
        return names + followed.filter { !names.contains($0) }
    }

    /// The flow with its end event kept apart from its steps: once a step starts on it, the flow
    /// ends at its last step. Quai Home refuses an event that is both.
    static func endingApart(_ flow: Flow) -> Flow {
        guard let end = flow.endOn, flow.steps.contains(where: { $0.on == end }) else { return flow }
        var next = flow
        next.endOn = nil
        return next
    }

    /// Why the flow can't be saved as it is, before asking Quai Home (which checks the rest).
    static func problem(_ flow: Flow) -> String? {
        if flow.name.trimmingCharacters(in: .whitespaces).isEmpty { return String(localized: "Give the flow a name.") }
        if flow.steps.contains(where: { $0.label.trimmingCharacters(in: .whitespaces).isEmpty }) {
            return String(localized: "Give each step a name.")
        }
        if Set(flow.steps.map(\.on)).count != flow.steps.count {
            return String(localized: "Two steps start on the same event.")
        }
        return nil
    }

    /// "None", "45 min", "2 h", "1 h 30 min", "1 day": a flow's lengths, as the editor says them.
    static func minutes(_ count: Int) -> String {
        if count == 0 { return String(localized: "None.length", defaultValue: "None") }
        let days = count / 1440
        if count % 1440 == 0 { return String(localized: "\(days) days") }
        if count < 60 { return String(localized: "\(count) min") }
        let hours = count / 60, rest = count % 60
        return rest == 0 ? String(localized: "\(hours) h") : String(localized: "\(hours) h \(rest) min")
    }

    /// A flow's step moved one place up or down; nothing past either end.
    static func moving(_ flow: Flow, step index: Int, by offset: Int) -> Flow {
        let target = index + offset
        guard flow.steps.indices.contains(index), flow.steps.indices.contains(target) else { return flow }
        var next = flow
        next.steps.swapAt(index, target)
        return next
    }
}
