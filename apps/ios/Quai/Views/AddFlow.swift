import SwiftUI

/// What the iPhone chose for a title: now (a series: these seasons), later, or a series' next seasons.
enum AddChoice {
    case now([Int])
    case later
    case nextSeasons
}

/// What adding or requesting a title came to, for the screen that asked to show.
struct AddOutcome {
    let result: SearchResult
    /// Where it stands now, until the next search reads it from Seerr.
    let state: TitleState
    /// "Added", "Requested".
    let title: String
    let notice: String
}

extension View {
    /// Adds the title set in `adding`: straight to Radarr or Sonarr (GLOSSARY: Add), or through Seerr
    /// when this iPhone requests as someone (Settings → Request as). A movie asks now or later; a
    /// series which seasons, its next seasons, or later. `working` holds its id meanwhile.
    func addFlow(
        _ adding: Binding<SearchResult?>,
        working: Binding<String?> = .constant(nil),
        done: @escaping @MainActor (AddOutcome) -> Void
    ) -> some View {
        modifier(AddFlow(adding: adding, working: working, done: done))
    }
}

private struct AddFlow: ViewModifier {
    @Environment(Connection.self) private var connection
    @Binding var adding: SearchResult?
    @Binding var working: String?
    let done: @MainActor (AddOutcome) -> Void
    /// A movie to add: now or later, asked in a dialog.
    @State private var movie: SearchResult?
    /// A series: its seasons, or how to follow it, in a sheet.
    @State private var series: SearchResult?
    @State private var failure: String?

    private var requests: Bool { connection.requestsThroughSeerr }

    func body(content: Content) -> some View {
        content
            .onChange(of: adding) { _, result in
                guard let result else { return }
                adding = nil
                if result.kind == .series {
                    series = result
                } else if requests {
                    send(result, .now([]))
                } else {
                    movie = result
                }
            }
            .confirmationDialog(
                movie?.title ?? "",
                isPresented: Binding(get: { movie != nil }, set: { if !$0 { movie = nil } }),
                titleVisibility: .visible,
                presenting: movie
            ) { result in
                Button("Add and search now") { send(result, .now([])) }
                Button("Add for later") { send(result, .later) }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("Later: in Radarr, not monitored. Monitor on its page downloads it.")
            }
            .sheet(item: $series) { result in
                SeasonPicker(result: result, adding: !requests) { choice in send(result, choice) }
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .alert(requests ? "Couldn't request it" : "Couldn't add it", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(failure ?? "")
            }
    }

    private func send(_ result: SearchResult, _ choice: AddChoice) {
        working = result.id
        Task {
            do {
                let outcome = try await Felt.result {
                    if requests {
                        try await request(result, choice)
                    } else {
                        try await add(result, choice)
                    }
                }
                done(outcome)
            } catch {
                failure = error.message(replacing: failure)
            }
            working = nil
        }
    }

    private func request(_ result: SearchResult, _ choice: AddChoice) async throws -> AddOutcome {
        guard case let .now(seasons) = choice else { throw AddFlowError.seerrCantFollow }
        let created = try await connection.request(result, seasons: seasons)
        await connection.loadLibrary()
        let notice = created.status == .approved
            ? "\(result.title) is on its way."
            : "\(result.title) waits for approval in Seerr."
        return AddOutcome(result: result, state: .requested, title: "Requested", notice: notice)
    }

    private func add(_ result: SearchResult, _ choice: AddChoice) async throws -> AddOutcome {
        let service = result.kind == .movie ? "Radarr" : "Sonarr"
        switch choice {
        case let .now(seasons):
            _ = try await connection.add(result, mode: .now, seasons: seasons)
            return AddOutcome(result: result, state: .requested, title: "Added", notice: "\(service) is looking for \(result.title).")
        case .later:
            _ = try await connection.add(result, mode: .later)
            return AddOutcome(result: result, state: .available, title: "Added for later", notice: "\(result.title) is in \(service), not monitored. Monitor on its page downloads it.")
        case .nextSeasons:
            _ = try await connection.add(result, mode: .nextSeasons)
            return AddOutcome(result: result, state: .available, title: "Following", notice: "Each new season of \(result.title) downloads as it airs.")
        }
    }
}

private enum AddFlowError: LocalizedError {
    case seerrCantFollow

    var errorDescription: String? { "Seerr only requests seasons that exist." }
}

/// How a series is added: its seasons now, only the seasons to come, or later.
private enum SeriesAddMode: String, CaseIterable, Identifiable {
    case now = "Now"
    case nextSeasons = "Next seasons"
    case later = "Later"

    var id: String { rawValue }

    var explanation: String {
        switch self {
        case .now: "The seasons chosen download now."
        case .nextSeasons: "What aired stays as it is: each new season downloads as it airs."
        case .later: "In Sonarr, not monitored: nothing downloads until Monitor on its page."
        }
    }
}

/// A series' seasons to request or add: the first one free is checked, "All" takes them all.
/// Adding straight to Sonarr (`adding`) also offers its next seasons only, or later; a series
/// Sonarr already has (some seasons in or asked for) can't be added again for later.
struct SeasonPicker: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    let result: SearchResult
    let adding: Bool
    let send: (AddChoice) -> Void
    @State private var seasons: [SeasonChoice]?
    @State private var chosen: Set<Int> = []
    @State private var mode: SeriesAddMode = .now
    @State private var error: String?

    init(result: SearchResult, adding: Bool, seasons: [SeasonChoice]? = nil, send: @escaping (AddChoice) -> Void) {
        self.result = result
        self.adding = adding
        self.send = send
        _seasons = State(initialValue: seasons)
        _chosen = State(initialValue: Self.firstChoice(seasons ?? []))
    }

    private var requestable: [Int] { (seasons ?? []).filter { $0.state == .requestable }.map(\.number) }

    private var modes: [SeriesAddMode] {
        guard adding else { return [.now] }
        return result.state == .requestable ? SeriesAddMode.allCases : [.now, .nextSeasons]
    }

    private static func firstChoice(_ seasons: [SeasonChoice]) -> Set<Int> {
        seasons.first { $0.state == .requestable }.map { [$0.number] } ?? []
    }

    private var verb: String { adding ? "Add" : "Request" }

    private var action: (label: String, enabled: Bool) {
        switch mode {
        case .now: (chosen.count == 1 ? "\(verb) 1 season" : "\(verb) \(chosen.count) seasons", !chosen.isEmpty)
        case .nextSeasons: ("Follow its next seasons", true)
        case .later: ("Add for later", true)
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if modes.count > 1 {
                        Picker("When", selection: $mode) {
                            ForEach(modes) { Text($0.rawValue).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        Text(mode.explanation)
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 4)
                    }
                    if mode == .now {
                        seasonList
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 8)
            }
            .background(Palette.background.ignoresSafeArea())
            .navigationTitle(result.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                if mode == .now {
                    ToolbarItem(placement: .primaryAction) {
                        Button(chosen.count == requestable.count && !requestable.isEmpty ? "Only one" : "All") {
                            if chosen.count == requestable.count {
                                chosen = Self.firstChoice(seasons ?? [])
                            } else {
                                chosen = Set(requestable)
                            }
                        }
                        .disabled(requestable.count < 2)
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button(action.label) {
                    switch mode {
                    case .now: send(.now(chosen.sorted()))
                    case .nextSeasons: send(.nextSeasons)
                    case .later: send(.later)
                    }
                    dismiss()
                }
                .buttonStyle(PillButtonStyle())
                .disabled(!action.enabled)
                .opacity(action.enabled ? 1 : 0.5)
                .padding(.horizontal, Metrics.gutter)
                .padding(.bottom, 8)
            }
        }
        .task {
            guard seasons == nil else { return }
            do {
                let read = try await connection.seasons(of: result)
                seasons = read
                chosen = Self.firstChoice(read)
            } catch {
                self.error = error.message(replacing: self.error)
            }
        }
    }

    @ViewBuilder private var seasonList: some View {
        if let error {
            MessageTile(title: "Can't read the seasons", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
        }
        if let seasons {
            if requestable.isEmpty {
                MessageTile(
                    title: adding ? "Nothing left to add" : "Nothing left to request",
                    message: adding ? "Every season is in or asked for. Next seasons follows the ones to come." : "Every season is in or asked for.",
                    systemImage: "checkmark.seal.fill",
                    color: Palette.ok
                )
            }
            GroupedSection {
                ForEach(seasons, id: \.number) { season in
                    SeasonRow(season: season, isOn: Binding(
                        get: { chosen.contains(season.number) },
                        set: { on in if on { chosen.insert(season.number) } else { chosen.remove(season.number) } }
                    ))
                }
            }
        } else if error == nil {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
        }
    }
}

private struct SeasonRow: View {
    let season: SeasonChoice
    @Binding var isOn: Bool

    var body: some View {
        if season.state == .requestable {
            Toggle(isOn: $isOn) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(season.label).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    if !season.stateLabel.isEmpty {
                        Text(season.stateLabel).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                    }
                }
            }
            .tint(.quaiAccent)
            .padding(.horizontal, 14)
            .frame(minHeight: 56)
        } else {
            ListRow(title: season.label, value: season.stateLabel)
        }
    }
}
