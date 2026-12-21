import SwiftUI

/// Settings → Flows → a flow, or Flows → New flow: one of this iPhone's own flows, edited here and
/// for this iPhone only (another iPhone has its own), under a preview of its Live Activity. Shown at
/// once from the flows and catalog Connection keeps. Quai Home checks it when it's saved and says
/// what's wrong.
struct FlowEditorView: View {
    enum Start: Hashable {
        case existing(String)
        case new(Flow)
    }

    let start: Start
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Flow?
    /// The flow as Quai Home has it; nil while a new one isn't saved.
    @State private var saved: Flow?
    @State private var takenIds: Set<String> = []
    /// The players (GLOSSARY) a playback flow can follow, as Quai Home last read them from the home's
    /// media servers; nil when none answered.
    @State private var offeredDevices: [Components.Schemas.Player]?
    @State private var status: String?
    @State private var notice: String?
    @State private var busy = false
    @State private var confirmsReset = false
    @State private var confirmsDelete = false
    @State private var duplicate: Flow?

    private var isNew: Bool { saved == nil }
    private var catalog: FlowCatalog? { connection.flowCatalog }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let draft {
                    form(draft)
                } else if status == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                }
                if let notice {
                    Text(notice).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText).padding(.horizontal, 8)
                }
                if let status {
                    Text(status).font(QuaiFont.caption).foregroundStyle(Palette.toFix).padding(.horizontal, 8)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 8)
        }
        .background(Palette.background.ignoresSafeArea())
        .navigationTitle(isNew ? "New flow" : "Edit flow")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(isNew ? "Create" : "Save") { save() }
                    .disabled(!canSave)
            }
        }
        .navigationDestination(item: $duplicate) { copy in
            FlowEditorView(start: .new(copy))
        }
        .confirmationDialog("Reset “\(saved?.name ?? "")” to how Quai ships it?", isPresented: $confirmsReset, titleVisibility: .visible) {
            Button("Reset", role: .destructive) { reset() }
        }
        .confirmationDialog("Delete “\(saved?.name ?? "")” from this iPhone? Its running activities end.", isPresented: $confirmsDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { delete() }
        }
        .task { await load() }
    }

    private var canSave: Bool {
        guard let draft, !busy else { return false }
        return FlowEditing.problem(draft) == nil && draft != saved
    }

    @ViewBuilder private func form(_ flow: Flow) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            TextField("Name", text: binding(\.name, limit: FlowEditing.maxName))
                .font(.system(.title, weight: .bold))
                .foregroundStyle(Palette.primaryText)
                .accessibilityLabel("Name")
            Text(FlowEditing.kindLine(flow.subject))
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
        }
        .padding(.horizontal, 4)
        FlowPreview(flow: flow)
        if let note = FlowEditing.problem(flow) ?? quietFooter(flow) {
            Text(note)
                .font(QuaiFont.caption)
                .foregroundStyle(FlowEditing.problem(flow) == nil ? Palette.secondaryText : Palette.toFix)
                .padding(.horizontal, 8)
        }
        GroupedSection(header: "Look") {
            ColourRow(selection: binding(\.color))
            NavigationLink {
                SymbolListView(selection: binding(\.icon), colour: Palette.flow(flow.color))
            } label: {
                ListRow(title: "Symbol", chevron: true) {
                    Image(systemName: flow.icon).foregroundStyle(Palette.flow(flow.color))
                }
            }
            .buttonStyle(.plain)
        }
        filter(flow)
        if let catalog {
            steps(flow, catalog)
            ending(flow, catalog)
        } else {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
        }
        actions(flow)
    }

    // MARK: Sections

    @ViewBuilder private func filter(_ flow: Flow) -> some View {
        switch flow.subject {
        case .media:
            GroupedSection {
                HStack {
                    Text("Follows").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    Spacer(minLength: 8)
                    Picker("Follows", selection: mediaType) {
                        ForEach(FlowEditing.follows, id: \.mediaType) { option in
                            Text(option.label).tag(option.mediaType)
                        }
                    }
                    .pickerStyle(.menu)
                    .tint(Palette.secondaryText)
                    // A menu picker wraps its choice by default, "Movies and series" on two lines
                    // with the room for one.
                    .fixedSize()
                }
                .padding(.horizontal, 14)
                .rowHeight(48)
            }
        case .playback:
            if let offered = offeredDevices, !offered.isEmpty {
                deviceToggles(offered)
            } else {
                GroupedSection(header: "Players", footer: "No player listed: comma-separated, as Jellyfin or Plex names them. Empty: every player.") {
                    TextField("Every player", text: devicesText)
                        .font(QuaiFont.body)
                        .textInputAutocapitalization(.never)
                        .padding(.horizontal, 14)
                        .rowHeight(48)
                }
            }
        case .day:
            GroupedSection(header: "Starts at", footer: "In the home's time, as HH:MM. Earlier when a release airs before.") {
                TextField("18:00", text: startsAt)
                    .font(QuaiFont.body.monospacedDigit())
                    .keyboardType(.numbersAndPunctuation)
                    .padding(.horizontal, 14)
                    .rowHeight(48)
            }
        case .request:
            EmptyView()
        }
    }

    /// Downloads go quiet at night on this iPhone: said where it's turned on.
    private func quietFooter(_ flow: Flow) -> String? {
        flow.subject == .media ? "Quiet at night: add Quai's filter to your Sleep Focus." : nil
    }

    /// The players a playback flow follows, each with who last played there when known: every one
    /// while all are on; the last one on stays on.
    private func deviceToggles(_ offered: [Components.Schemas.Player]) -> some View {
        let names = offered.map(\.name)
        let filter = draft?.filter ?? .init()
        let followedCount = names.filter(filter.follows).count
        return GroupedSection(header: "Players", footer: "Every player while all are on.") {
            ForEach(offered, id: \.name) { device in
                Toggle(isOn: Binding(
                    get: { filter.follows(device.name) },
                    set: { followed in
                        guard let current = draft?.filter else { return }
                        draft?.filter = current.following(device.name, followed, among: names)
                    }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(device.name).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                        if let user = device.lastUser {
                            Text(user).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                        }
                    }
                }
                .tint(.quaiAccent)
                .disabled(filter.follows(device.name) && followedCount == 1)
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .frame(minHeight: 48)
            }
        }
    }

    private func steps(_ flow: Flow, _ catalog: FlowCatalog) -> some View {
        GroupedSection(header: "Steps", footer: "The last step ends the Live Activity.") {
            ForEach(Array(flow.steps.enumerated()), id: \.element.id) { index, step in
                NavigationLink {
                    StepEditorView(
                        step: stepBinding(index),
                        subject: flow.subject,
                        catalog: catalog,
                        position: index,
                        count: flow.steps.count,
                        move: { offset in moveStep(index, by: offset) },
                        delete: { deleteStep(index) }
                    )
                } label: {
                    ListRow(title: step.label, systemImage: step.icon, iconColor: Palette.flow(flow.color), value: catalog.label(of: step.on), chevron: true)
                }
                .buttonStyle(.plain)
            }
            if flow.steps.count < FlowEditing.maxSteps {
                Button { addStep(catalog) } label: {
                    HStack {
                        Text("Add a step").font(QuaiFont.body).foregroundStyle(Palette.accent)
                        Spacer()
                    }
                    .padding(.horizontal, 14)
                    .rowHeight(48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func ending(_ flow: Flow, _ catalog: FlowCatalog) -> some View {
        GroupedSection(header: "End", footer: "A Live Activity left without news ends where it is after the expiry.") {
            Picker(selection: endOn) {
                Text("At the last step").tag(String?.none)
                ForEach(catalog.stepEvents(flow.subject).filter { event in !flow.steps.contains { $0.on == event._type } }, id: \._type) { event in
                    Text(FlowEditing.eventName(event.label)).tag(String?.some(event._type.rawValue))
                }
            } label: {
                Text("Ends on").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
            }
            .tint(Palette.secondaryText)
            .padding(.horizontal, 14)
            .rowHeight(48)
            MinutesRow(title: "Stays after its end", minutes: binding(\.lingerMinutes), range: 0...60, step: 5)
            if flow.subject == .media {
                OptionalMinutesRow(title: "Grey when stalled", minutes: binding(\.stalledAfterMinutes), defaultMinutes: 120)
            }
            OptionalMinutesRow(title: "Ends without news", minutes: binding(\.expireAfterMinutes), defaultMinutes: 60)
        }
    }

    @ViewBuilder private func actions(_ flow: Flow) -> some View {
        if let saved {
            GroupedSection(footer: "The test plays the flow's steps on this iPhone, about half a minute: lock it to watch.") {
                actionRow("Test on this iPhone", systemImage: "play.circle.fill") { test(saved.id) }
                actionRow("Duplicate", systemImage: "plus.square.on.square") {
                    duplicate = FlowEditing.newFlow(from: flow, named: FlowEditing.copyName(of: flow))
                }
                if saved.builtIn {
                    actionRow("Reset to how Quai ships it", systemImage: "arrow.counterclockwise", colour: Palette.alert) {
                        confirmsReset = true
                    }
                }
                actionRow("Delete this flow", systemImage: "trash", colour: Palette.alert) {
                    confirmsDelete = true
                }
            }
        }
    }

    private func actionRow(_ title: String, systemImage: String, colour: Color = Palette.accent, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ListRow(title: title, systemImage: systemImage, iconColor: colour)
        }
        .buttonStyle(.plain)
        .disabled(busy)
    }

    // MARK: Bindings

    private func binding<Value>(_ path: WritableKeyPath<Flow, Value>) -> Binding<Value> {
        Binding(
            get: { draft.map { $0[keyPath: path] } ?? Self.placeholder[keyPath: path] },
            set: { value in draft?[keyPath: path] = value }
        )
    }

    private func binding(_ path: WritableKeyPath<Flow, String>, limit: Int) -> Binding<String> {
        Binding(
            get: { draft?[keyPath: path] ?? "" },
            set: { value in draft?[keyPath: path] = String(value.prefix(limit)) }
        )
    }

    private func stepBinding(_ index: Int) -> Binding<FlowStep> {
        Binding(
            get: { draft.flatMap { $0.steps.indices.contains(index) ? $0.steps[index] : nil } ?? Self.placeholder.steps[0] },
            set: { step in
                guard draft?.steps.indices.contains(index) == true else { return }
                draft?.steps[index] = step
            }
        )
    }

    private var mediaType: Binding<String> {
        Binding(
            get: { draft?.filter.mediaType?.rawValue ?? "any" },
            set: { value in draft?.filter.mediaType = Components.Schemas.FlowFilter.MediaTypePayload(rawValue: value) }
        )
    }

    private var devicesText: Binding<String> {
        Binding(
            get: { draft?.filter.devices?.joined(separator: ", ") ?? "" },
            set: { text in
                let names = text.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                draft?.filter.devices = names
            }
        )
    }

    private var startsAt: Binding<String> {
        Binding(get: { draft?.filter.startsAt ?? "" }, set: { text in draft?.filter.startsAt = text.isEmpty ? nil : text })
    }

    private var endOn: Binding<String?> {
        Binding(
            get: { draft?.endOn?.rawValue },
            set: { value in draft?.endOn = value.flatMap(Components.Schemas.EventType.init(rawValue:)) }
        )
    }

    /// What a binding reads before the flow is loaded: never shown.
    private static let placeholder = Flow(
        id: "",
        name: "",
        builtIn: false,
        enabled: true,
        color: FlowEditing.palette[0],
        icon: FlowEditing.icons[0],
        subject: .media,
        filter: .init(),
        steps: [FlowStep(id: "step-1", label: "", icon: "sparkles", on: Components.Schemas.EventType.allCases[0], show: .init())],
        lingerMinutes: 0
    )

    // MARK: Changes

    private func addStep(_ catalog: FlowCatalog) {
        guard let flow = draft, let step = FlowEditing.newStep(for: flow, events: catalog.stepEvents(flow.subject)) else { return }
        draft?.steps.append(step)
    }

    private func moveStep(_ index: Int, by offset: Int) {
        guard let flow = draft else { return }
        draft = FlowEditing.moving(flow, step: index, by: offset)
    }

    private func deleteStep(_ index: Int) {
        guard let count = draft?.steps.count, count > 1, index < count else { return }
        draft?.steps.remove(at: index)
    }

    /// Starts from the flows and catalog Connection keeps, then reads them again behind.
    private func load() async {
        if let flows = connection.flows { start(from: flows) }
        if connection.flows == nil { await connection.loadPreferences() }
        guard let flows = connection.flows else {
            status = "Quai Home didn't answer: come back in a moment."
            return
        }
        start(from: flows)
        do {
            try await connection.loadFlowCatalog()
            status = nil
        } catch {
            if catalog == nil { status = error.message(replacing: status) }
        }
    }

    /// The flow edited, from this iPhone's flows; what was already being edited stays.
    private func start(from all: [Components.Schemas.IphoneFlow]) {
        takenIds = Set(all.map(\.id))
        switch start {
        case let .existing(id):
            guard let flow = all.first(where: { $0.id == id }) else {
                if draft == nil { status = "This flow is gone." }
                return
            }
            // Read again: what isn't being changed follows it.
            let unchanged = draft == nil || draft == saved
            saved = flow.flow
            offeredDevices = flow.devices
            if unchanged { draft = flow.flow }
        case let .new(flow):
            // A new playback flow offers the devices Quai Home listed with another one.
            offeredDevices = all.first { $0.subject == .playback && $0.devices != nil }?.devices
            if draft == nil { draft = flow }
        }
    }

    private func save() {
        guard var flow = draft else { return }
        if isNew { flow.id = FlowEditing.newId(for: flow.name, taken: takenIds) }
        busy = true
        Task {
            defer { busy = false }
            do {
                let result = try await connection.saveFlow(flow)
                saved = result
                draft = result
                takenIds.insert(result.id)
                notice = isNew ? "Flow created." : "Saved: new Live Activities follow it from now on."
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }

    private func test(_ id: String) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await connection.testFlow(id)
                notice = "Test sent to this iPhone: lock it to watch (about 30 s)."
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }

    private func reset() {
        guard let flow = saved else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let shipped = try await connection.resetFlow(flow.id)
                saved = shipped
                draft = shipped
                notice = "Back to how Quai ships it."
                status = nil
            } catch {
                status = error.message(replacing: status)
            }
        }
    }

    private func delete() {
        guard let flow = saved else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await connection.removeFlow(flow.id)
                status = nil
                dismiss()
            } catch {
                status = error.message(replacing: status)
            }
        }
    }
}
