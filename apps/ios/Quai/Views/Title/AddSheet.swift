import SwiftUI

/// What the add sheet offers and sends, apart from how it shows it (GLOSSARY: Add, Requester): an add
/// reads Radarr's or Sonarr's choices (Monitor and Search, the seasons, the profile and folder of the
/// title last added), a request Seerr's seasons. A series' first season free is chosen; "All" takes them all.
struct AddForm {
    let result: SearchResult
    /// Requested through Seerr, else added straight to Radarr or Sonarr.
    let requests: Bool
    /// The same settings for several movies (a collection's): no interactive search, which is for one title.
    let several: Bool
    /// Radarr's or Sonarr's profiles and folders, once read, for an add.
    private(set) var choices: Components.Schemas.AddChoices?
    private(set) var seasons: [SeasonChoice]?
    var choice = AddChoice()

    init(result: SearchResult, requests: Bool, several: Bool = false) {
        self.result = result
        self.requests = requests
        self.several = several
    }

    var isSeries: Bool { result.kind == .series }
    /// Not in Radarr or Sonarr yet: its profile and folder to choose.
    var isNew: Bool { result.state == .requestable }
    var isLoaded: Bool { requests ? seasons != nil : choices != nil }
    /// An add's two settings, Monitor and Search: not for a request, nor a series' next seasons.
    var choosesSettings: Bool { !requests && !choice.nextSeasons }
    /// A series' seasons are chosen to monitor or search for them: not with neither.
    var choosesSeasons: Bool { isSeries && !choice.nextSeasons && (requests || !settled.asksNothing) }

    /// A series is added for seasons chosen, or for its next seasons; a movie and a request have no such choice.
    var offersNextSeasons: Bool { !requests && isSeries }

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
        several ? searchesOfOne.filter { $0 != .interactive } : searchesOfOne
    }

    private var searchesOfOne: [Components.Schemas.AddSearch] {
        guard choices?.monitor == true else {
            if !choice.monitor { return [.none] }
            return choices?.interactiveSearch == true ? [.now, .interactive] : [.now]
        }
        if choice.monitor { return [.now, .interactive, .none] }
        return isSeries ? [.none] : [.interactive, .none]
    }

    /// "Request", "Add to Sonarr"; "Add" for a series Sonarr already has.
    var action: String {
        if requests { return String(localized: "Request") }
        return isNew ? String(localized: "Add to \(result.kind.serviceName)") : String(localized: "Add")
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
    // "All" has its own key: it agrees with the seasons in French.
    var allLabel: String { allChosen ? String(localized: "Only one") : String(localized: "All.seasons", defaultValue: "All") }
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
        choice.seriesType = choices.seriesType
        choice.tags = choices.tagIds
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

extension Components.Schemas.AddSearch {
    /// "Search now", "Interactive search", "None" (GLOSSARY: Add).
    var label: String {
        switch self {
        case .now: String(localized: "Search now")
        case .interactive: String(localized: "Interactive search")
        // Its own key: no search, a feminine in French.
        case .none: String(localized: "None.search", defaultValue: "None")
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
                    if form.offersNextSeasons {
                        SegmentedPicker(title: String(localized: "Add"), selection: $form.choice.nextSeasons, options: [false, true]) {
                            $0 ? String(localized: "Next seasons") : String(localized: "Seasons")
                        }
                    }
                    if form.choosesSettings, form.isLoaded {
                        AddMonitorAndSearch(form: $form)
                    }
                    loading
                    if form.choosesSeasons, let seasons = form.seasons {
                        seasonList(seasons)
                    }
                    if form.isNew { AddServiceSettings(form: $form) }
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
            MessageTile.failure(form.requests ? String(localized: "Can't read the seasons") : String(localized: "Can't read \(service)"), error)
        } else if !form.isLoaded {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
        }
    }

    private func seasonList(_ seasons: [SeasonChoice]) -> some View {
        GroupedSection(header: String(localized: "Seasons")) {
            ForEach(seasons, id: \.number) { season in
                SeasonRow(season: season, requesting: form.requests, isOn: Binding(
                    get: { form.isChosen(season.number) },
                    set: { form.choose(season.number, $0) }
                ))
            }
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

/// The two settings of an add, Radarr's and Sonarr's own words.
struct AddMonitorAndSearch: View {
    @Binding var form: AddForm

    var body: some View {
        GroupedSection {
            ToggleRow(title: String(localized: "Monitor"), isOn: $form.monitor)
            MenuPickerRow(title: String(localized: "Search"), selection: $form.choice.search, options: form.searches, label: \.label)
                .disabled(form.searches.count < 2)
        }
    }
}

/// The profile and folder in Radarr or Sonarr, those of the title last added at first, as its tags; a series' type, Sonarr's.
/// Nothing until they are read.
struct AddServiceSettings: View {
    @Binding var form: AddForm

    var body: some View {
        if let choices = form.choices {
            GroupedSection(header: String(localized: "In \(form.result.kind.serviceName)")) {
                MenuPickerRow(title: String(localized: "Quality profile"), selection: $form.choice.qualityProfileId, options: choices.profiles.map { Optional($0.id) }, label: form.profileName)
                MenuPickerRow(title: String(localized: "Folder"), selection: $form.choice.rootFolderPath, options: choices.folders.map(Optional.some)) { $0 ?? "" }
                if choices.seriesType != nil {
                    MenuPickerRow(title: String(localized: "Series type"), selection: $form.choice.seriesType, options: SeriesType.all.map(Optional.some)) { $0?.label ?? "" }
                }
                if let tags = choices.tags, !tags.isEmpty {
                    MenuMultiPickerRow(
                        title: String(localized: "Tags"), selection: Binding(get: { form.choice.tags ?? [] }, set: { form.choice.tags = $0 }),
                        options: tags.map(\.id), staysOpen: true
                    ) { id in tags.first { $0.id == id }?.label ?? "" }
                }
            }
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
            ToggleRow(title: season.label, caption: stateLabel, isOn: $isOn)
        } else {
            ListRow(title: season.label, value: stateLabel)
        }
    }
}
