import SwiftUI

/// What the add sheet offers and sends, apart from how it shows it (GLOSSARY: Add, Requester): an add
/// reads Radarr's or Sonarr's choices (Monitor and Search, the seasons, the profile and folder of the
/// title last added), a request Seerr's seasons. A series' first season free is chosen; "All" takes them all.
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
    /// Not in Radarr or Sonarr yet: its profile and folder to choose.
    var isNew: Bool { result.state == .requestable }
    var isLoaded: Bool { requests ? seasons != nil : choices != nil }
    /// An add's two settings, Monitor and Search: not for a request, nor a series' next seasons.
    var choosesSettings: Bool { !requests && choice.mode != .nextSeasons }
    /// A series' seasons are chosen to monitor or search for them: not with neither.
    var choosesSeasons: Bool { isSeries && choice.mode != .nextSeasons && (requests || !settled.asksNothing) }

    /// A series' seasons chosen, or its next seasons; a movie has no such choice.
    var modes: [Components.Schemas.AddMode] { !requests && isSeries ? [.now, .nextSeasons] : [.now] }

    /// Monitor: changing it keeps a search it still offers, else its first one.
    var monitor: Bool {
        get { choice.monitor }
        set {
            choice.monitor = newValue
            if !searches.contains(choice.search) { choice.search = searches[0] }
        }
    }

    /// The searches offered. Not monitored: no Search now (neither Radarr nor Sonarr searches what it doesn't
    /// monitor), and for a series no interactive search either (Sonarr's is for the seasons it monitors). A Quai
    /// Home from before Monitor and Search only adds monitored and searched (or, a newer one, its release to
    /// pick), or neither.
    var searches: [Components.Schemas.AddSearch] {
        guard choices?.monitor == true else {
            if !choice.monitor { return [.none] }
            return choices?.interactiveSearch == true ? [.now, .interactive] : [.now]
        }
        if choice.monitor { return [.now, .interactive, .none] }
        return isSeries ? [.none] : [.interactive, .none]
    }

    /// "Request", "Add to Sonarr"; "Add" for a series Sonarr already has.
    var action: String {
        if requests { return "Request" }
        return isNew ? "Add to \(result.kind.serviceName)" : "Add"
    }

    /// Nothing to send for a title Radarr or Sonarr has when nothing is asked of it.
    private var asksNothing: Bool { choosesSettings && !isNew && settled.asksNothing }

    var canSend: Bool { isLoaded && (!choosesSeasons || !choice.seasons.isEmpty) && !asksNothing }

    /// The choice with a search its settings offer: Monitor and Search now where they aren't chosen.
    private var settled: AddChoice {
        var settled = choice
        if !choosesSettings {
            settled.monitor = true
            settled.search = .now
        } else if !searches.contains(settled.search) {
            settled.search = searches[0]
        }
        return settled
    }

    /// What is sent: settled, with the seasons only when they are chosen.
    var sent: AddChoice {
        var sent = settled
        if !choosesSeasons { sent.seasons = [] }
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
    /// "Seasons" (the ones chosen), "Next seasons". `later` is an older app's word, never shown.
    var label: String {
        switch self {
        case .now, .later: "Seasons"
        case .nextSeasons: "Next seasons"
        }
    }
}

extension Components.Schemas.AddSearch {
    /// "Search now", "Interactive search", "None" (GLOSSARY: Add).
    var label: String {
        switch self {
        case .now: "Search now"
        case .interactive: "Interactive search"
        case .none: "None"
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
                        SegmentedPicker(title: "Add", selection: $form.choice.mode, options: form.modes, label: \.label)
                    }
                    if form.choosesSettings, form.isLoaded {
                        monitorAndSearch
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

    /// The two settings of an add, Radarr's and Sonarr's own words.
    private var monitorAndSearch: some View {
        GroupedSection {
            Toggle(isOn: $form.monitor) {
                Text("Monitor").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
            }
            .tint(.quaiAccent)
            .padding(.horizontal, 14)
            .rowHeight(48)
            MenuPickerRow(title: "Search", selection: $form.choice.search, options: form.searches, label: \.label)
                .disabled(form.searches.count < 2)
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
