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
    /// Why the flow couldn't be read.
    @State private var status: String?
    @State private var notice: String?
    @State private var asking = Asking()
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
        .failureAlert(String(localized: "Flows"), failure: $asking.failure)
        .task { await load() }
    }

    private var canSave: Bool {
        guard let draft, !asking.isWaiting else { return false }
        return draft != saved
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
        GroupedSection(header: String(localized: "Look")) {
            ColourRow(selection: binding(\.color))
            NavigationLink {
                SymbolListView(selection: binding(\.icon), colour: Palette.flow(flow.color))
            } label: {
                ListRow(title: String(localized: "Symbol"), chevron: true) {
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
            if connection.playbackFlowsFollow {
                GroupedSection(header: String(localized: "Live Activity · Viewers")) {
                    ViewerRows(
                        offered: ViewersView.offered(connection.viewers, followed: flow.filter.followedViewers),
                        followed: Binding { flow.filter.followedViewers } set: { draft?.filter.viewers = $0 }
                    )
                }
                players(flow.filter)
            }
        case .request:
            EmptyView()
        }
    }

    /// The players this flow follows, among those the media servers know. None of them on is every
    /// player, its first row.
    private func players(_ filter: Components.Schemas.FlowFilter) -> some View {
        GroupedSection(header: String(localized: "Live Activity · Players")) {
            ToggleRow(title: String(localized: "Every player"), isOn: Binding { filter.followedPlayers.isEmpty } set: { on in if on { draft?.filter.players = nil } })
                .disabled(filter.followedPlayers.isEmpty)
                .accessibilityIdentifier("player-every")
            ForEach(FlowEditing.offeredPlayers(connection.players, followed: filter.followedPlayers), id: \.self) { name in
                ToggleRow(title: name, isOn: Binding {
                    filter.followedPlayers.contains(name)
                } set: { on in
                    draft?.filter = filter.following(player: name, on)
                })
                .accessibilityIdentifier("player-\(name)")
            }
        }
    }

    /// Downloads go quiet at night on this iPhone: said where it's turned on.
    private func quietFooter(_ flow: Flow) -> String? {
        flow.subject == .media ? String(localized: "Quiet at night: add Quai's filter to your Sleep Focus.") : nil
    }

    private func steps(_ flow: Flow, _ catalog: FlowCatalog) -> some View {
        GroupedSection(header: String(localized: "Steps"), footer: String(localized: "The last step ends the Live Activity.")) {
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
            if let step = FlowEditing.newStep(for: flow, events: catalog.stepEvents(flow.subject)) {
                Button { addStep(step) } label: {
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
        GroupedSection(header: String(localized: "End"), footer: String(localized: "A Live Activity left without news ends where it is after the expiry.")) {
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
            MinutesRow(title: String(localized: "Stays after its end"), minutes: binding(\.lingerMinutes), range: 0...60, step: 5)
            if flow.subject == .media {
                OptionalMinutesRow(title: String(localized: "Grey when stalled"), minutes: binding(\.stalledAfterMinutes), defaultMinutes: 120)
            }
            OptionalMinutesRow(title: String(localized: "Ends without news"), minutes: binding(\.expireAfterMinutes), defaultMinutes: 60)
        }
    }

    @ViewBuilder private func actions(_ flow: Flow) -> some View {
        if let saved {
            GroupedSection(footer: String(localized: "The test plays the flow's steps on this iPhone, about half a minute: lock it to watch.")) {
                actionRow(String(localized: "Test on this iPhone"), systemImage: "play.circle.fill") { test(saved.id) }
                actionRow(String(localized: "Duplicate"), systemImage: "plus.square.on.square") {
                    duplicate = FlowEditing.newFlow(from: flow, named: FlowEditing.copyName(of: flow))
                }
                if saved.builtIn {
                    actionRow(String(localized: "Reset to how Quai ships it"), systemImage: "arrow.counterclockwise", colour: Palette.alert) {
                        confirmsReset = true
                    }
                }
                actionRow(String(localized: "Delete this flow"), systemImage: "trash", colour: Palette.alert) {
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
        .disabled(asking.isWaiting)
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
                guard var flow = draft, flow.steps.indices.contains(index) else { return }
                flow.steps[index] = step
                draft = FlowEditing.endingApart(flow)
            }
        )
    }

    private var mediaType: Binding<String> {
        Binding(
            get: { draft?.filter.mediaType?.rawValue ?? "any" },
            set: { value in draft?.filter.mediaType = Components.Schemas.FlowFilter.MediaTypePayload(rawValue: value) }
        )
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

    private func addStep(_ step: FlowStep) {
        guard var flow = draft else { return }
        flow.steps.append(step)
        draft = FlowEditing.endingApart(flow)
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
            status = String(localized: "Quai Home didn't answer: come back in a moment.")
            return
        }
        start(from: flows)
        do {
            try await connection.loadFlowCatalog()
            status = nil
        } catch {
            if catalog == nil { status = error.message(replacing: status) }
        }
        // Those the flow follows list all the same when the media servers aren't read.
        if draft?.subject == .playback, connection.playbackFlowsFollow {
            try? await connection.loadViewers()
            try? await connection.loadPlayers()
        }
    }

    /// The flow edited, from this iPhone's flows; what was already being edited stays.
    private func start(from all: [Components.Schemas.Flow]) {
        takenIds = Set(all.map(\.id))
        switch start {
        case let .existing(id):
            guard let flow = all.first(where: { $0.id == id }) else {
                if draft == nil { status = String(localized: "This flow is gone.") }
                return
            }
            // Read again: what isn't being changed follows it.
            let unchanged = draft == nil || draft == saved
            saved = flow
            if unchanged { draft = flow }
        case let .new(flow):
            if draft == nil { draft = flow }
        }
    }

    private func save() {
        guard var flow = draft else { return }
        if let problem = FlowEditing.problem(flow) {
            asking.failure = problem
            return
        }
        if isNew { flow.id = FlowEditing.newId(for: flow.name, taken: takenIds) }
        asking.run(felt: false) { [flow] in try await connection.saveFlow(flow) } then: { result in
            notice = isNew ? String(localized: "Flow created.") : String(localized: "Saved: new Live Activities follow it from now on.")
            saved = result
            draft = result
            takenIds.insert(result.id)
        }
    }

    private func test(_ id: String) {
        asking.run(felt: false) { try await connection.testFlow(id) } then: { _ in
            notice = String(localized: "Test sent to this iPhone: lock it to watch (about 30 s).")
        }
    }

    private func reset() {
        guard let flow = saved else { return }
        asking.run(felt: false) { try await connection.resetFlow(flow.id) } then: { shipped in
            saved = shipped
            draft = shipped
            notice = String(localized: "Back to how Quai ships it.")
        }
    }

    private func delete() {
        guard let flow = saved else { return }
        asking.run(felt: false) { try await connection.removeFlow(flow.id) } then: { _ in dismiss() }
    }
}
