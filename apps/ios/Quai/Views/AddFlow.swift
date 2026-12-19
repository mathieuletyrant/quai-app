import SwiftUI

/// What the iPhone chose for a title: when, a series' seasons, and for an add (GLOSSARY: Add) the
/// profile and folder in Radarr or Sonarr, nil to keep those of the title last added.
struct AddChoice: Equatable {
    var mode: Components.Schemas.AddMode = .now
    var seasons: [Int] = []
    var qualityProfileId: Int?
    var rootFolderPath: String?
}

/// What adding or requesting a title came to, for the screen that asked to show.
struct AddOutcome {
    let result: SearchResult
    /// Where it stands now, until the next search reads it again.
    let state: TitleState
    /// "Added", "Requested".
    let title: String
    let notice: String
}

extension View {
    /// Adds the title set in `adding`: straight to Radarr or Sonarr (GLOSSARY: Add), or through Seerr
    /// when this iPhone requests as someone (Settings → Add or request), a movie then at once.
    /// `working` holds its id meanwhile.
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
    /// The title whose add (or request) sheet is open.
    @State private var asking: SearchResult?
    @State private var failure: String?

    private var requests: Bool { connection.requestsThroughSeerr }

    func body(content: Content) -> some View {
        content
            .onChange(of: adding) { _, result in
                guard let result else { return }
                adding = nil
                if requests, result.kind == .movie {
                    send(result, AddChoice())
                } else {
                    asking = result
                }
            }
            .sheet(item: $asking) { result in
                AddSheet(result: result, requests: requests) { choice in send(result, choice) }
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
                let outcome = try await Felt.result(await requests ? request(result, choice) : add(result, choice))
                done(outcome)
            } catch {
                failure = error.message(replacing: failure)
            }
            working = nil
        }
    }

    private func request(_ result: SearchResult, _ choice: AddChoice) async throws -> AddOutcome {
        let created = try await connection.request(result, seasons: choice.seasons)
        await connection.loadLibrary()
        let notice = created.status == .approved
            ? "\(result.title) is on its way."
            : "\(result.title) waits for approval in Seerr."
        return AddOutcome(result: result, state: .requested, title: "Requested", notice: notice)
    }

    /// In the library once added: a series partly, its seasons left out still to add.
    private func add(_ result: SearchResult, _ choice: AddChoice) async throws -> AddOutcome {
        _ = try await connection.add(result, choice: choice)
        let service = result.kind.serviceName
        let state: TitleState = result.kind == .series ? .partial : .available
        return switch choice.mode {
        case .now: AddOutcome(result: result, state: state, title: "Added", notice: "\(service) is looking for \(result.title).")
        case .later: AddOutcome(result: result, state: state, title: "Added for later", notice: "\(result.title) is in \(service), not monitored.")
        case .nextSeasons: AddOutcome(result: result, state: state, title: "Following", notice: "\(result.title)'s next seasons download as they air.")
        }
    }
}

extension Components.Schemas.AddMode: Identifiable {
    var id: String { rawValue }

    /// "Now", "Next seasons", "Later".
    var label: String {
        switch self {
        case .now: "Now"
        case .nextSeasons: "Next seasons"
        case .later: "Later"
        }
    }
}

/// The sheet that adds a title to Radarr or Sonarr, or requests it through Seerr (`requests`).
/// An add reads what Radarr or Sonarr offers: when (now, later, a series' next seasons), the
/// seasons, the profile and folder (those of the title last added). A request: Seerr's seasons.
/// A series' first season free is checked, "All" takes them all.
struct AddSheet: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    let result: SearchResult
    let requests: Bool
    let send: (AddChoice) -> Void
    /// Radarr's or Sonarr's profiles and folders, for an add.
    @State private var choices: Components.Schemas.AddChoices?
    @State private var seasons: [SeasonChoice]?
    @State private var choice = AddChoice()
    @State private var error: String?

    init(result: SearchResult, requests: Bool, send: @escaping (AddChoice) -> Void) {
        self.result = result
        self.requests = requests
        self.send = send
    }

    private var isSeries: Bool { result.kind == .series }
    /// Not in Radarr or Sonarr yet: its profile and folder to choose, and Later.
    private var isNew: Bool { result.state == .requestable }
    private var free: [Int] { (seasons ?? []).filter { $0.state == .requestable }.map(\.number) }

    private var modes: [Components.Schemas.AddMode] {
        if requests { return [.now] }
        if !isSeries { return [.now, .later] }
        return isNew ? [.now, .nextSeasons, .later] : [.now, .nextSeasons]
    }

    private var loaded: Bool { requests ? seasons != nil : choices != nil }

    private var action: String {
        if requests { return "Request" }
        return isNew ? "Add to \(result.kind.serviceName)" : "Add"
    }

    private var sendable: Bool { loaded && (!isSeries || choice.mode != .now || !choice.seasons.isEmpty) }

    private static func firstChoice(choices: Components.Schemas.AddChoices?, seasons: [SeasonChoice]) -> AddChoice {
        AddChoice(
            seasons: seasons.first { $0.state == .requestable }.map { [$0.number] } ?? [],
            qualityProfileId: choices?.qualityProfileId,
            rootFolderPath: choices?.rootFolderPath
        )
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if modes.count > 1 {
                        Picker("When", selection: $choice.mode) {
                            ForEach(modes) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.segmented)
                    }
                    if let error {
                        MessageTile(title: requests ? "Can't read the seasons" : "Can't read \(result.kind.serviceName)", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                    } else if !loaded {
                        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                    }
                    if isSeries, choice.mode == .now, let seasons {
                        GroupedSection(header: "Seasons") {
                            ForEach(seasons, id: \.number) { season in
                                SeasonRow(season: season, isOn: Binding(
                                    get: { choice.seasons.contains(season.number) },
                                    set: { on in choice.seasons = on ? (choice.seasons + [season.number]).sorted() : choice.seasons.filter { $0 != season.number } }
                                ))
                            }
                        }
                    }
                    if isNew, let choices {
                        GroupedSection(header: "In \(result.kind.serviceName)") {
                            MenuPickerRow(title: "Quality profile", selection: $choice.qualityProfileId, options: choices.profiles.map { Optional($0.id) }) { id in
                                choices.profiles.first { $0.id == id }?.name ?? ""
                            }
                            MenuPickerRow(title: "Folder", selection: $choice.rootFolderPath, options: choices.folders.map(Optional.some)) { $0 ?? "" }
                        }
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
                if isSeries, choice.mode == .now {
                    ToolbarItem(placement: .primaryAction) {
                        Button(choice.seasons.count == free.count && !free.isEmpty ? "Only one" : "All") {
                            choice.seasons = choice.seasons.count == free.count ? Array(free.prefix(1)) : free
                        }
                        .disabled(free.count < 2)
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button(action) {
                    var sent = choice
                    if !isSeries || sent.mode != .now { sent.seasons = [] }
                    send(sent)
                    dismiss()
                }
                .buttonStyle(PillButtonStyle())
                .disabled(!sendable)
                .opacity(sendable ? 1 : 0.5)
                .padding(.horizontal, Metrics.gutter)
                .padding(.bottom, 8)
            }
        }
        .task { await load() }
    }

    private func load() async {
        guard !loaded else { return }
        do {
            if requests {
                let read = try await connection.seasons(of: result)
                seasons = read
                choice = Self.firstChoice(choices: nil, seasons: read)
            } else {
                let read = try await connection.addChoices(of: result)
                choices = read
                seasons = read.seasons
                choice = Self.firstChoice(choices: read, seasons: read.seasons)
            }
        } catch {
            self.error = error.message(replacing: self.error)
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
            .rowHeight(56)
        } else {
            ListRow(title: season.label, value: season.stateLabel)
        }
    }
}
