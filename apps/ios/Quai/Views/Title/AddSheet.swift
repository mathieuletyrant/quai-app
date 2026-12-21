import SwiftUI

/// What the add sheet offers and sends, apart from how it shows it (GLOSSARY: Add, Requester): an add
/// reads Radarr's or Sonarr's choices (when, the seasons, the profile and folder of the title last
/// added), a request Seerr's seasons. A series' first season free is chosen; "All" takes them all.
struct AddForm {
    let result: SearchResult
    /// Requested through Seerr, else added straight to Radarr or Sonarr.
    let requests: Bool
    /// Radarr's or Sonarr's profiles and folders, once read, for an add.
    private(set) var choices: Components.Schemas.AddChoices?
    private(set) var seasons: [SeasonChoice]?
    var choice = AddChoice()

    init(result: SearchResult, requests: Bool) {
        self.result = result
        self.requests = requests
    }

    var isSeries: Bool { result.kind == .series }
    /// Not in Radarr or Sonarr yet: its profile and folder to choose, and Later.
    var isNew: Bool { result.state == .requestable }
    var isLoaded: Bool { requests ? seasons != nil : choices != nil }
    /// A series' seasons are chosen only to get them now.
    var choosesSeasons: Bool { isSeries && choice.mode == .now }
    /// An add now chooses who picks the release, with a Quai Home that adds without searching.
    var choosesSearch: Bool { !requests && choice.mode == .now && choices?.interactiveSearch == true }

    var modes: [Components.Schemas.AddMode] {
        if requests { return [.now] }
        if !isSeries { return [.now, .later] }
        return isNew ? [.now, .nextSeasons, .later] : [.now, .nextSeasons]
    }

    /// "Request", "Add to Sonarr"; "Add" for a series Sonarr already has.
    var action: String {
        if requests { return "Request" }
        return isNew ? "Add to \(result.kind.serviceName)" : "Add"
    }

    var canSend: Bool { isLoaded && (!choosesSeasons || !choice.seasons.isEmpty) }

    /// What is sent: the seasons and the search only when they are chosen.
    var sent: AddChoice {
        var sent = choice
        if !choosesSeasons { sent.seasons = [] }
        if !choosesSearch { sent.search = .now }
        return sent
    }

    /// The seasons not in the library nor asked for.
    private var free: [Int] { (seasons ?? []).filter { $0.state == .requestable }.map(\.number) }
    private var allChosen: Bool { !free.isEmpty && choice.seasons.count == free.count }

    /// The toolbar's: "All", or back to "Only one" once all are.
    var allLabel: String { allChosen ? "Only one" : "All" }
    var canChooseAll: Bool { free.count > 1 }

    mutating func toggleAll() {
        choice.seasons = allChosen ? Array(free.prefix(1)) : free
    }

    func isChosen(_ season: Int) -> Bool { choice.seasons.contains(season) }

    mutating func choose(_ season: Int, _ chosen: Bool) {
        choice.seasons = chosen ? Set(choice.seasons).union([season]).sorted() : choice.seasons.filter { $0 != season }
    }

    /// Radarr's or Sonarr's answer: its seasons, and the profile and folder it would add with.
    mutating func read(_ choices: Components.Schemas.AddChoices) {
        self.choices = choices
        read(seasons: choices.seasons)
        choice.qualityProfileId = choices.qualityProfileId
        choice.rootFolderPath = choices.rootFolderPath
    }

    /// The seasons, the first one free chosen.
    mutating func read(seasons: [SeasonChoice]) {
        self.seasons = seasons
        choice.seasons = seasons.first { $0.state == .requestable }.map { [$0.number] } ?? []
    }

    /// The name of a profile Radarr or Sonarr offers.
    func profileName(_ id: Int?) -> String {
        choices?.profiles.first { $0.id == id }?.name ?? ""
    }
}

extension Components.Schemas.AddMode {
    /// "Now", "Next seasons", "Later".
    var label: String {
        switch self {
        case .now: "Now"
        case .nextSeasons: "Next seasons"
        case .later: "Later"
        }
    }
}

/// Who picks the release of a title added now (GLOSSARY: Search now, Interactive search).
enum AddSearch: Hashable {
    case now
    case interactive

    var label: String {
        switch self {
        case .now: "Search now"
        case .interactive: "Interactive search"
        }
    }
}

/// The sheet that adds a title to Radarr or Sonarr, or requests it through Seerr: `AddForm` decides,
/// this shows it.
struct AddSheet: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    let send: (AddChoice) -> Void
    @State private var form: AddForm
    @State private var error: String?

    init(result: SearchResult, requests: Bool, send: @escaping (AddChoice) -> Void) {
        self.send = send
        _form = State(initialValue: AddForm(result: result, requests: requests))
    }

    private var service: String { form.result.kind.serviceName }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if form.modes.count > 1 {
                        SegmentedPicker(title: "When", selection: $form.choice.mode, options: form.modes, label: \.label)
                    }
                    if form.choosesSearch {
                        SegmentedPicker(title: "Search", selection: $form.choice.search, options: [.now, .interactive], label: \.label)
                    }
                    loading
                    if form.choosesSeasons, let seasons = form.seasons {
                        seasonList(seasons)
                    }
                    if form.isNew, let choices = form.choices {
                        settings(choices)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
                .padding(.vertical, 8)
            }
            .background(Palette.background.ignoresSafeArea())
            .navigationTitle(form.result.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .safeAreaInset(edge: .bottom) { sendButton }
        }
        .task { await load() }
    }

    @ViewBuilder private var loading: some View {
        if let error {
            MessageTile.failure(form.requests ? "Can't read the seasons" : "Can't read \(service)", error)
        } else if !form.isLoaded {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
        }
    }

    private func seasonList(_ seasons: [SeasonChoice]) -> some View {
        GroupedSection(header: "Seasons") {
            ForEach(seasons, id: \.number) { season in
                SeasonRow(season: season, requesting: form.requests, isOn: Binding(
                    get: { form.isChosen(season.number) },
                    set: { form.choose(season.number, $0) }
                ))
            }
        }
    }

    /// The profile and folder in Radarr or Sonarr, those of the title last added at first.
    private func settings(_ choices: Components.Schemas.AddChoices) -> some View {
        GroupedSection(header: "In \(service)") {
            MenuPickerRow(title: "Quality profile", selection: $form.choice.qualityProfileId, options: choices.profiles.map { Optional($0.id) }, label: form.profileName)
            MenuPickerRow(title: "Folder", selection: $form.choice.rootFolderPath, options: choices.folders.map(Optional.some)) { $0 ?? "" }
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button("Cancel") { dismiss() }
        }
        if form.choosesSeasons {
            ToolbarItem(placement: .primaryAction) {
                Button(form.allLabel) { form.toggleAll() }
                    .disabled(!form.canChooseAll)
            }
        }
    }

    private var sendButton: some View {
        Button(form.action) {
            send(form.sent)
            dismiss()
        }
        .buttonStyle(PillButtonStyle())
        .disabled(!form.canSend)
        .opacity(form.canSend ? 1 : 0.5)
        .padding(.horizontal, Metrics.gutter)
        .padding(.bottom, 8)
    }

    private func load() async {
        guard !form.isLoaded else { return }
        do {
            if form.requests {
                let seasons = try await connection.seasons(of: form.result)
                form.read(seasons: seasons)
            } else {
                let choices = try await connection.addChoices(of: form.result)
                form.read(choices)
            }
        } catch {
            self.error = error.message(replacing: self.error)
        }
    }
}

private struct SeasonRow: View {
    let season: SeasonChoice
    let requesting: Bool
    @Binding var isOn: Bool

    private var stateLabel: String { season.stateLabel(requesting: requesting) }

    var body: some View {
        if season.state == .requestable {
            Toggle(isOn: $isOn) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(season.label).font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                    if !stateLabel.isEmpty {
                        Text(stateLabel).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                    }
                }
            }
            .tint(.quaiAccent)
            .padding(.horizontal, 14)
            .rowHeight(56)
        } else {
            ListRow(title: season.label, value: stateLabel)
        }
    }
}
