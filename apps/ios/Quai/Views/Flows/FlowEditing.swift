import Foundation

typealias Flow = Components.Schemas.Flow
typealias FlowStep = Components.Schemas.FlowStep

extension Components.Schemas.IphoneFlow {
    /// The flow itself, as the editor changes and saves it; `devices` stays with the list.
    var flow: Flow {
        Flow(
            id: id,
            name: name,
            builtIn: builtIn,
            enabled: enabled,
            color: color,
            icon: icon,
            subject: subject,
            filter: filter,
            steps: steps,
            endOn: endOn,
            lingerMinutes: lingerMinutes,
            stalledAfterMinutes: stalledAfterMinutes,
            expireAfterMinutes: expireAfterMinutes
        )
    }
}

extension Components.Schemas.FlowFilter {
    /// Whether a playback flow follows a player: every one while it names none.
    func follows(_ device: String) -> Bool {
        guard let devices, !devices.isEmpty else { return true }
        return devices.contains(device)
    }

    /// One device checked or unchecked among those offered. Back to every device once all are
    /// checked, so a player a media server sees later is followed too; none checked is every device too,
    /// as Quai reads it (the editor keeps the last one on).
    func following(_ device: String, _ followed: Bool, among offered: [String]) -> Self {
        var chosen = Set(offered.filter(follows))
        if followed { chosen.insert(device) } else { chosen.remove(device) }
        var next = self
        next.devices = chosen.isEmpty || chosen.isSuperset(of: offered) ? nil : offered.filter(chosen.contains)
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
    case progress, speed, eta, timer, since, list

    var label: String {
        switch self {
        case .progress: "Progress"
        case .speed: "Speed"
        case .eta: "Time left"
        case .timer: "Countdown to end"
        case .since: "Time since"
        case .list: "Releases, ticked off"
        }
    }

    /// What a step of this kind of flow can show: Quai Home keeps nothing else (`stepShows`).
    static func offered(for subject: Components.Schemas.FlowSubject) -> [Self] {
        switch subject {
        case .media: [.progress, .speed, .eta]
        case .playback: [.timer]
        case .request: []
        case .day: [.list]
        }
    }

    func isOn(in show: Components.Schemas.StepShow) -> Bool {
        switch self {
        case .progress: show.progress ?? false
        case .speed: show.speed ?? false
        case .eta: show.eta ?? false
        case .timer: show.timer ?? false
        case .since: show.since ?? false
        case .list: show.list ?? false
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
        case .list: next.list = value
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
        case .media: "Downloads"
        case .playback: "Playback"
        case .request: "Requests"
        case .day: "Today's releases"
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
        BuiltIn(subject: .day, id: "today"),
    ]

    /// The built-in flows this iPhone deleted, to add back as Quai ships them.
    static func deletedBuiltIns(in flows: [Flow]) -> [BuiltIn] {
        builtIns.filter { builtIn in !flows.contains { $0.id == builtIn.id } }
    }

    /// "A download flow": what a flow is, under its name in the editor.
    static func kindLine(_ subject: Components.Schemas.FlowSubject) -> String {
        switch subject {
        case .media: "A download flow"
        case .playback: "A playback flow"
        case .request: "A request flow"
        case .day: "A today's releases flow"
        }
    }

    /// What a download flow can follow, by the filter's raw value, as its Follows row says it.
    static let follows: [(mediaType: String, label: String)] = [
        ("any", "Movies and series"),
        ("movie", "Movies only"),
        ("series", "Series only"),
    ]

    /// "Movies only": what a download flow follows; absent, movies and series.
    static func followsLabel(_ mediaType: String?) -> String {
        follows.first { $0.mediaType == (mediaType ?? "any") }?.label ?? follows[0].label
    }

    /// The step the editor's preview shows: the second, a Live Activity under way, else the only one.
    static func previewStep(of flow: Flow) -> Int {
        min(1, flow.steps.count - 1)
    }

    /// The flows as Connection keeps them, with one just saved: in its place, its devices kept, or
    /// added at the end.
    static func keeping(_ flow: Flow, in flows: [Components.Schemas.IphoneFlow]) -> [Components.Schemas.IphoneFlow] {
        let kept = Components.Schemas.IphoneFlow(
            id: flow.id,
            name: flow.name,
            builtIn: flow.builtIn,
            enabled: flow.enabled,
            color: flow.color,
            icon: flow.icon,
            subject: flow.subject,
            filter: flow.filter,
            steps: flow.steps,
            endOn: flow.endOn,
            lingerMinutes: flow.lingerMinutes,
            stalledAfterMinutes: flow.stalledAfterMinutes,
            expireAfterMinutes: flow.expireAfterMinutes,
            devices: flows.first { $0.id == flow.id }?.devices
        )
        guard let index = flows.firstIndex(where: { $0.id == flow.id }) else { return flows + [kept] }
        var next = flows
        next[index] = kept
        return next
    }

    /// "My downloads": a new flow's name, before its user gives it one.
    static func newName(for subject: Components.Schemas.FlowSubject) -> String {
        "My \(subjectLabel(subject).lowercased())"
    }

    /// "Download copy", within the name's length.
    static func copyName(of flow: Flow) -> String {
        String("\(flow.name) copy".prefix(maxName))
    }

    /// A step added at the end: the first event of this kind no step uses yet, an id not taken.
    static func newStep(for flow: Flow, events: [Components.Schemas.CatalogEvent]) -> FlowStep? {
        guard flow.steps.count < maxSteps,
              let event = events.first(where: { event in !flow.steps.contains { $0.on == event._type } }) ?? events.first
        else { return nil }
        var number = flow.steps.count + 1
        while flow.steps.contains(where: { $0.id == "step-\(number)" }) {
            number += 1
        }
        return FlowStep(id: "step-\(number)", label: String(eventName(event.label).prefix(maxLabel)), icon: "sparkles", on: event._type, show: .init())
    }

    /// Why the flow can't be saved as it is, before asking Quai Home (which checks the rest).
    static func problem(_ flow: Flow) -> String? {
        if flow.name.trimmingCharacters(in: .whitespaces).isEmpty { return "Give the flow a name." }
        if flow.steps.contains(where: { $0.label.trimmingCharacters(in: .whitespaces).isEmpty }) {
            return "Give each step a name."
        }
        return nil
    }

    /// "None", "45 min", "2 h", "1 h 30 min", "1 day": a flow's lengths, as the editor says them.
    static func minutes(_ count: Int) -> String {
        if count == 0 { return "None" }
        if count % 1440 == 0 { return count == 1440 ? "1 day" : "\(count / 1440) days" }
        if count < 60 { return "\(count) min" }
        let hours = count / 60, rest = count % 60
        return rest == 0 ? "\(hours) h" : "\(hours) h \(rest) min"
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
