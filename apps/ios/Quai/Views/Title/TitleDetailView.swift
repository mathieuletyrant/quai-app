import SwiftUI

/// A title of the library, opened from its poster: where it stands, its story; a movie's
/// file, a series' seasons with what each misses; Search now and an interactive search for what Radarr or Sonarr wants,
/// Monitor for a title it doesn't monitor, and for a series, its other seasons to add (or request
/// through Seerr) or its next seasons to follow. Then its title info from Seerr: Cast &
/// Crew, Where to watch, Recommendations, Studios; a face or a poster opens its page in place.
struct TitleDetailView: View {
    /// The title as it was when its page opened, and as the library has it since: monitored, downloading, here.
    private let opened: LibraryItem
    @State private var current: LibraryItem?
    /// Set on a page pushed in a title's sheet: closes the sheet.
    private let closeSheet: (() -> Void)?
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var adding: SearchResult?
    /// The series' id while the add flow works on it.
    @State private var working: String?
    /// What each Monitor switch is being turned to, by its id, while Radarr or Sonarr is asked.
    @State private var switching: [String: Bool] = [:]
    /// What Edit is writing (its quality profile, folder, series type or tags) while Radarr or Sonarr is asked.
    @State private var editing: EditTitle?
    @State private var notice: String?
    @State private var noticeTitle = String(localized: "Added")
    @State private var asking = Asking()
    @State private var siteOpening = SiteOpening()
    /// Read when the page opens: nil until then, or when it couldn't be.
    @State private var detail: TitleDetail?
    @State private var detailError: String?
    /// Its torrents, read after the rest: nil until then, or when they couldn't be.
    @State private var torrents: TitleTorrents?
    @State private var torrentsError: String?
    /// Its subtitles with Bazarr's, read after the rest: nil until then, without Bazarr, or when they couldn't be.
    @State private var subtitles: TitleSubtitles?
    @State private var subtitlesError: String?
    @State private var subtitlesSearch = SubtitlesSearch()
    @State private var toDelete: TitleToDelete?
    /// One of its seasons, to delete alone: the page stays open.
    @State private var seasonToDelete: TitleToDelete?
    /// The id (the title's, or a season's) whose Search now runs, and those that ran.
    @State private var searching: String?
    @State private var searched: Set<String> = []
    @State private var interactive: InteractiveSearch?
    @State private var grabbed = Grabbed()
    /// What Seerr says of it (GLOSSARY: title info): nil until read, or when it can't be.
    @State private var info: TitleInfo?

    init(item: LibraryItem, closeSheet: (() -> Void)? = nil) {
        opened = item
        self.closeSheet = closeSheet
    }

    private var item: LibraryItem { current ?? opened }

    /// The series to get more seasons of: added straight to Sonarr, or requested when this iPhone
    /// requests through Seerr (Quai Home reaching it, the series with a TMDB id).
    private var requestable: SearchResult? {
        guard let series = item.moreSeasons else { return nil }
        guard connection.requestsThroughSeerr else { return series }
        return connection.reaches(.seerr) && series.tmdbId != nil ? series : nil
    }

    /// The collection a movie is part of: Radarr names it with the rest of the page, before Seerr does. Its movies are
    /// Seerr's to say: none in a home without it.
    private var collection: CollectionRef? {
        connection.reaches(.seerr) ? detail?.collection ?? info?.collection : nil
    }

    private var shortcuts: [TitleShortcut] {
        var shown: [TitleShortcut] = []
        if let trailer = info?.trailer { shown.append(.trailer { openURL(trailer) }) }
        if let webUrls = item.webUrls, !webUrls.isEmpty {
            shown.append(.service(item.serviceName, opening: siteOpening.isOpening(TitleShortcut.serviceId)) {
                openService(webUrls)
            })
        }
        return shown
    }

    private func openService(_ webUrls: [String]) {
        Task {
            await siteOpening.open(TitleShortcut.serviceId, finding: {
                await connection.siteToOpen(webUrls)
            }, open: { openURL($0) })
        }
    }

    private var statusLine: (text: String, color: Color) {
        switch item.status {
        case .available:
            if let have = item.episodes?.have, have > 0 {
                return ([String(localized: "Available"), String(localized: "\(have) episodes on disk")].joined(separator: " · "), Palette.ok)
            }
            return (String(localized: "Available"), Palette.ok)
        case .downloading:
            return ([String(localized: "Downloading"), item.progress.map(Format.percent)].compactMap(\.self).joined(separator: " · "), Palette.downloads)
        case .wanted:
            return (item.kind == .movie ? String(localized: "Wanted · no file yet") : String(localized: "Wanted · episodes missing"), Palette.wantedText)
        case .notAvailable:
            return (item.kind == .movie ? String(localized: "Not available · not out yet") : String(localized: "Nothing missing · nothing to download"), Palette.secondaryText)
        case .notMonitored:
            // A series has its own key: it agrees in the feminine in French.
            return (item.kind == .movie ? String(localized: "Not monitored") : String(localized: "Not monitored.feminine", defaultValue: "Not monitored"), Palette.secondaryText)
        }
    }

    var body: some View {
        TitlePage(
            poster: item.posterUrl,
            title: item.title,
            facts: [item.caption, item.runtimeLabel, Rating.label(info?.rating)].compactMap(\.self).joined(separator: " · "),
            genres: item.genres.flatMap { $0.isEmpty ? nil : $0.prefix(3).joined(separator: ", ") },
            status: statusLine
        ) {
            if item.status == .downloading, let progress = item.progress {
                ProgressBar(value: progress, color: Palette.downloads)
            }
            if let notice {
                MessageTile(title: noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
            }
            if let detail, detail.searchable {
                searches(detail)
            } else if let detail, picksOnly(detail) {
                if grabbed.has(allOf: detail) { grabbedTile } else { interactiveSearchButton }
            }
            if item.status == .notMonitored {
                notMonitoredActions
            }
            if let series = requestable {
                if working == series.id {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    // Second to Search now or Monitor when they show: one main action per page.
                    Button(RequestButton.moreSeasons.label(requests: connection.requestsThroughSeerr)) { adding = series }
                        .buttonStyle(PillButtonStyle(prominent: detail?.searchable != true && item.status != .notMonitored))
                        .accessibilityIdentifier("request-more-seasons")
                }
            }
        } details: {
            // Its page's; its library row's from a Quai Home older than that.
            StoryCard(overview: detail?.overview ?? item.overview)
            if let collection { CollectionTile(collection: collection, open: item.tmdbId) }
            GroupedSection {
                if let episodesLine = item.episodesLine {
                    ListRow(title: String(localized: "Episodes"), value: episodesLine)
                }
                if let releaseDay = item.releaseDay.flatMap({ Format.day($0) }) {
                    ListRow(title: String(localized: "Release day"), value: releaseDay)
                }
                if let addedAt = item.addedAt {
                    ListRow(title: String(localized: "Added"), value: Date(timeIntervalSince1970: addedAt).formatted(date: .abbreviated, time: .omitted))
                }
                ListRow(title: String(localized: "In"), value: item.serviceName)
                // Not shown by a Quai Home older than Edit.
                if let choices = detail?.edit {
                    TitleEditRows(title: item.title, choices: choices, writing: editing, edit: edit)
                }
                monitorSwitch
                nextSeasonsSwitch
            }
            if let file = detail?.file {
                MediaFileSection(
                    file: file, subtitles: subtitles?.of(item.id), subtitlesSearch: subtitlesSearch, searchSubtitles: searchSubtitles
                )
            }
            if let seasons = detail?.seasons, !seasons.isEmpty {
                SeasonsSection(
                    seasons: seasons, next: detail?.next, searching: searching, searched: searched,
                    search: searchNow, grabbed: grabbed,
                    interactiveSearch: detail?.interactiveSearch == true ? { id, code in openInteractiveSearch(id, code: code) } : nil,
                    replace: detail?.replaceable == true ? { id, code in openInteractiveSearch(id, code: code) } : nil,
                    monitor: monitorSeason,
                    monitoring: hasMonitorSwitch ? SeasonsMonitoring(
                        series: detail?.monitored == true, switching: switching, set: setMonitored
                    ) : nil,
                    delete: { seasonToDelete = TitleToDelete(id: $0.id, title: item.title, seasonName: $0.name, titleId: item.id) },
                    subtitles: subtitles, subtitlesSearch: subtitlesSearch, searchSubtitles: searchSubtitles
                )
            }
            if detail?.hasFiles == true, let torrents = torrents?.shown(hasSeedingClient: connection.hasSeedingClient) {
                TitleTorrentsSection(torrents: torrents, opensTransfersAs: connection.listsTorrents ? item.title : nil)
            }
            ForEach([detailError, torrentsError ?? torrents?.unavailableLine, subtitlesError].compactMap(\.self), id: \.self) { problem in
                ScreenNote(problem)
            }
            if let info {
                TitleInfoSections(info: info)
            }
            if item.canBeDeleted {
                GroupedSection {
                    Button { toDelete = TitleToDelete(id: item.id, title: item.title) } label: {
                        ListRow(title: item.kind.deleteLabel, systemImage: "trash", iconColor: Palette.alert)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("delete-title")
                }
            }
        }
        .posterBackdrop(item.posterThumbnail)
        .addFlow($adding, working: $working) { outcome in
            noticeTitle = outcome.title
            notice = outcome.notice
            // More seasons, added for an interactive search: they are listed here, to pick from.
            if outcome.opens != nil { Task { await loadDetail() } }
        }
        .interactiveSearchPage($interactive) { grabbed.insert($0) }
        .titleSheetBar(shortcuts: shortcuts, close: close)
        // Gone from the library, or without its files: its page closes.
        .deleteTitleSheet($toDelete, deleted: close)
        // A season gone: its series' page says so.
        .deleteTitleSheet($seasonToDelete) {
            Task {
                await loadDetail()
                await loadTorrents()
            }
        }
        // Gone from the library, it stays as it was: its page closes.
        .onChange(of: connection.library?.version, initial: true) {
            current = connection.library?.items.first { $0.id == opened.id } ?? current
        }
        .task(id: item.id) { await loadDetail() }
        .task(id: item.id) { await loadTorrents() }
        .task(id: item.id) { await loadSubtitles() }
        .task(id: item.tmdbId) { await loadInfo() }
        .failureAlert(asking)
    }

    /// Closes the sheet, from its root or from a page pushed in it.
    private func close() {
        if let closeSheet { closeSheet() } else { dismiss() }
    }

    /// The Monitor button waits.
    private var monitorButtonRunning: Bool { asking.isWaiting(for: Self.monitorKey) }
    private static let monitorKey = "monitor"

    /// The Monitor switch replaces the Monitor button; a Quai Home older than it keeps the button.
    private var hasMonitorSwitch: Bool { detail?.monitored != nil }

    /// A title Radarr or Sonarr doesn't monitor (one added with Monitor off): for a movie, an interactive
    /// search, whose grab leaves it not monitored. Its Monitor switch is among its facts; a Quai Home older
    /// than the switch shows the Monitor button here instead, which also searches.
    @ViewBuilder private var notMonitoredActions: some View {
        if let detail, item.kind == .movie, detail.interactiveSearch == true, !detail.searchable {
            if grabbed.has(allOf: detail) {
                grabbedTile
            } else if monitorButtonRunning {
                ProgressView().frame(maxWidth: .infinity)
            } else if hasMonitorSwitch {
                interactiveSearchButton
            } else {
                // One under the other where the page is too narrow (its left column on a wide screen) or the text too large.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { monitorOrPick.frame(minWidth: 150) }
                    VStack(spacing: 10) { monitorOrPick }
                }
            }
        } else if !hasMonitorSwitch {
            monitorButton
        }
    }

    @ViewBuilder private var monitorOrPick: some View {
        monitorButton
        interactiveSearchButton
    }

    /// The Monitor button of a Quai Home older than the switch: a title Radarr or Sonarr doesn't monitor,
    /// monitored and searched for: a series, every season with aired episodes missing.
    @ViewBuilder private var monitorButton: some View {
        if monitorButtonRunning {
            ProgressView().frame(maxWidth: .infinity)
        } else {
            Button("Monitor") { monitor() }
                .buttonStyle(PillButtonStyle(prominent: detail?.searchable != true))
                .accessibilityIdentifier("monitor")
        }
    }

    private func monitor() {
        notice = nil
        asking.run(Self.monitorKey, failing: String(localized: "Couldn't monitor it")) { try await connection.monitor(item) } then: { _ in
            noticeTitle = String(localized: "Monitored")
            notice = String(localized: "\(item.serviceName) is looking for it, and grabs what it finds as it would on its own.")
        }
    }

    /// The title's Monitor switch: whether Radarr monitors the movie, or Sonarr the series. Turning it searches
    /// nothing. Not shown by a Quai Home older than it.
    @ViewBuilder private var monitorSwitch: some View {
        if let monitored = detail?.monitored {
            MonitorToggle(
                isOn: monitored, turningTo: switching[item.id], serviceName: item.serviceName, identifier: "monitor-switch"
            ) { setMonitored(item.id, $0) }
        }
    }

    /// A series' Next seasons switch: whether Sonarr monitors the seasons announced later. Not shown for a movie,
    /// nor by a Quai Home older than it.
    @ViewBuilder private var nextSeasonsSwitch: some View {
        if let nextSeasons = detail?.nextSeasons {
            MonitorToggle(
                title: String(localized: "Next seasons"), line: MonitorSwitch.nextSeasonsLine, isOn: nextSeasons,
                turningTo: switching[Self.nextSeasonsKey], serviceName: item.serviceName, identifier: "next-seasons-switch"
            ) { monitored in
                turn(Self.nextSeasonsKey, to: monitored, failing: MonitorSwitch.nextSeasonsFailureTitle) {
                    try await connection.setNextSeasons(item.id, monitored)
                }
            }
        }
    }

    /// Where the Next seasons switch waits among the switches being turned: no library id is that.
    private static let nextSeasonsKey = "nextSeasons"

    /// A Monitor switch turned, by the id of what it is for: the title, a season or an episode.
    private func setMonitored(_ id: String, _ monitored: Bool) {
        turn(id, to: monitored, failing: MonitorSwitch.failureTitle(turningOn: monitored)) {
            try await connection.setMonitored(id, monitored)
        }
    }

    /// A switch of the page turned: it shows where it goes while its service is asked, then the page reads again.
    private func turn(_ key: String, to monitored: Bool, failing title: String, _ write: @escaping @MainActor () async throws -> Void) {
        switching[key] = monitored
        notice = nil
        asking.run(key, failing: title, write) { _ in await loadDetail() } ended: { switching[key] = nil }
    }

    /// Edit: the profile, folder, series type or tags picked are written, its row showing it meanwhile; then the page reads again.
    private func edit(_ change: EditTitle) {
        editing = change
        notice = nil
        asking.run(failing: String(localized: "Couldn't edit it")) { try await connection.editTitle(item.id, change) } then: { _ in
            await loadDetail()
        } ended: { editing = nil }
    }

    /// The Monitor button of an older Quai Home for one season Sonarr doesn't monitor: once asked, the season says
    /// it is searched for.
    private func monitorSeason(_ id: String) {
        searching = id
        asking.run(failing: String(localized: "Couldn't monitor it")) { try await connection.monitorSeason(id) } then: { _ in
            searched.insert(id)
            await loadDetail()
        } ended: { searching = nil }
    }

    /// Nothing shows when it can't be read: the rest of the page doesn't need it.
    private func loadInfo() async {
        guard let tmdbId = connection.titleInfoId(of: item) else { return }
        info = try? await connection.titleInfo(item.kind, tmdbId: tmdbId)
    }

    private func loadDetail() async {
        do {
            detail = try await connection.titleDetail(item)
            detailError = nil
        } catch where error.isCancellation {
            return
        } catch {
            detailError = String(localized: "Couldn't read its files: \(error.quaiMessage)")
        }
    }

    private func loadTorrents() async {
        do {
            torrents = try await connection.titleTorrents(item)
            torrentsError = nil
        } catch where error.isCancellation {
            return
        } catch {
            torrentsError = String(localized: "Couldn't read its torrents: \(error.quaiMessage)")
        }
    }

    private func loadSubtitles() async {
        guard connection.reaches(.bazarr) else { return }
        do {
            subtitles = try await connection.titleSubtitles(item)
            subtitlesError = nil
        } catch where error.isCancellation {
            return
        } catch {
            subtitlesError = String(localized: "Couldn't read its subtitles: \(error.quaiMessage)")
        }
    }

    private func searchSubtitles(_ id: String) {
        subtitlesSearch.running = id
        asking.run(failing: String(localized: "Couldn't search")) { try await connection.searchSubtitles(id) } then: { _ in
            subtitlesSearch.asked.insert(id)
        } ended: { subtitlesSearch.running = nil }
    }

    /// The title's searches, until what it misses was grabbed. A series' interactive searches are its
    /// seasons' and its episodes'.
    @ViewBuilder private func searches(_ detail: TitleDetail) -> some View {
        if grabbed.has(allOf: detail) {
            grabbedTile
        } else if item.kind == .movie, detail.interactiveSearch == true {
            if searched.contains(item.id) || searching == item.id {
                movieSearches
            } else {
                // One under the other where the page is too narrow (its left column on a wide screen) or the text too large.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { movieSearches.frame(minWidth: 150) }
                    VStack(spacing: 10) { movieSearches }
                }
            }
        } else {
            searchNowButton
        }
    }

    /// A movie on disk, whose file the release picked replaces; or a monitored one Radarr doesn't see out yet: it
    /// won't search it, the indexers may have it all the same.
    private func picksOnly(_ detail: TitleDetail) -> Bool {
        guard item.kind == .movie else { return false }
        return detail.replaceable == true || (detail.interactiveSearch == true && item.status != .notMonitored)
    }

    private var grabbedTile: some View {
        MessageTile(
            title: String(localized: "Grabbed"),
            message: String(localized: "\(item.serviceName) is downloading it."),
            systemImage: "checkmark.circle.fill",
            color: Palette.ok
        )
    }

    @ViewBuilder private var movieSearches: some View {
        searchNowButton
        interactiveSearchButton
    }

    private var interactiveSearchButton: some View {
        Button("Interactive search") { openInteractiveSearch(item.id) }
            .buttonStyle(PillButtonStyle(prominent: false))
            .accessibilityIdentifier("interactive-search")
    }

    /// `code`: the season's or the episode's ("S02", "S02E09").
    private func openInteractiveSearch(_ id: String, code: String? = nil) {
        interactive = connection.interactiveSearch(
            id, title: [item.title, code].compactMap(\.self).joined(separator: " · "), in: item
        )
    }

    /// The title's own Search now: the movie, or every season that misses episodes.
    @ViewBuilder private var searchNowButton: some View {
        if searched.contains(item.id) {
            MessageTile(
                title: String(localized: "Searching"),
                message: String(localized: "\(item.serviceName) is looking for it on the indexers, and grabs what it finds as it would on its own."),
                systemImage: "magnifyingglass.circle.fill",
                color: Palette.ok
            )
        } else if searching == item.id {
            ProgressView().frame(maxWidth: .infinity)
        } else {
            Button("Search now") { searchNow(item.id) }
                .buttonStyle(PillButtonStyle())
                .accessibilityIdentifier("search-now")
        }
    }

    private func searchNow(_ id: String) {
        searching = id
        asking.run(failing: String(localized: "Couldn't search")) { try await connection.searchNow(id) } then: { _ in
            searched.insert(id)
        } ended: { searching = nil }
    }
}
