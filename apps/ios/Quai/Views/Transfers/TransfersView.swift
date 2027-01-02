import SwiftUI

/// Transfers (GLOSSARY): the torrents and Usenet jobs of the home's download clients, with what each does now,
/// followed (GLOSSARY: Follow) while the screen is shown. Filtered to what downloads, seeds or is
/// stopped, searched at its foot, sorted from its menu; opened from a title's page, on that title's torrents alone. A swipe
/// on a torrent pauses it or resumes it, or removes it from its client with its files; its long press offers the same.
struct TransfersView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(TorrentSort.storageKey) private var sort = TorrentSort.activity
    @State private var opensHistory = false
    @State private var filter = TorrentFilter.all
    @State private var client: ServiceState?
    @State private var focus: TorrentFocus?
    @State private var search = ""
    @FocusState private var searching: Bool
    /// The torrent Remove was chosen for, until confirmed.
    @State private var removing: Torrent?
    @State private var asking = Asking()

    /// `focus`: the title whose torrents are shown alone, until its chip is taken off.
    /// `opensHistory`: open the page straight away for the screenshots.
    init(focus: TorrentFocus? = nil, client: ServiceState? = nil, opensHistory: Bool = false) {
        _opensHistory = State(initialValue: opensHistory)
        _focus = State(initialValue: focus)
        _client = State(initialValue: client)
    }

    private var read: Torrents? { connection.torrents }
    private var transferKind: TransferKind {
        if let client { return client.service.isUsenet ? .jobs : .torrents }
        return TransferKind(connection.services?.items ?? [], read: read)
    }

    private func searchPrompt(for kind: TransferKind) -> LocalizedStringKey {
        switch kind {
        case .torrents: "Search torrents"
        case .jobs: "Search jobs"
        case .mixed: "Search transfers"
        }
    }

    var body: some View {
        let kind = transferKind
        let torrents = (read?.torrents ?? []).of(client)
        let shown = torrents.shown(filter, kind: kind, focus: focus, search: search, by: kind.sort(sort))
        let unavailable = read?.unavailableLine(for: client)
        let processingNote = read?.processingNote(for: client)
        let failure = kind == .torrents ? String(localized: "Can't read the torrents") : String(localized: "Can't read the transfers")
        return Screen(swipeableRows: true) {
            ScreenHeader(title: String(localized: "Transfers"), subtitle: read == nil ? nil : torrents.summary(for: kind)) {
                HStack(spacing: 8) {
                    if kind == .jobs, focus == nil, connection.listsJobHistory {
                        Button("History") { opensHistory = true }
                            .buttonStyle(FixButtonStyle(prominent: false))
                            .fixedSize()
                            .accessibilityIdentifier("job-history")
                    }
                    MenuCapsule { sortMenu(for: kind) }
                }
            }
        } content: {
            if let client {
                FilterChip(title: client.name) { self.client = nil }
            }
            if let focus {
                FilterChip(title: focus.title) { self.focus = nil }
                    .accessibilityIdentifier("torrents-focus")
            }
            SegmentedPicker(title: String(localized: "Show"), selection: $filter, options: kind.filters) {
                $0.title(for: kind)
            }
            ReadStates(\.torrents, failing: failure, isEmpty: torrents.showsEmptyMessage(for: shown, unavailable: unavailable ?? processingNote)) {
                if let unavailable {
                    ScreenNote(unavailable)
                }
                if let processingNote { ScreenNote(processingNote) }
            } empty: {
                MessageTile(title: kind.emptyTitle, message: filter.noneLine(search: search, kind: kind), systemImage: "arrow.up.arrow.down", color: Palette.transfers)
            }
            if !shown.isEmpty {
                let namesClient = torrents.namesClient
                ForEach(shown) { torrent in
                    TorrentRow(torrent: torrent, namesClient: namesClient)
                        .opacity(asking.isWaiting(for: torrent.id) ? 0.4 : 1)
                        .swipeActions(edge: .leading) { buttons(torrent.actions(swiped: .leading), on: torrent, swiped: true) }
                        .swipeActions(edge: .trailing) { buttons(torrent.actions(swiped: .trailing), on: torrent, swiped: true) }
                        .contextMenu { buttons(torrent.actions, on: torrent) }
                        .disabled(asking.isWaiting)
                }
            }
        }
        .onChange(of: kind) { _, kind in
            if !kind.filters.contains(filter) { filter = .all }
        }
        .navigationDestination(isPresented: $opensHistory) { JobHistoryView(client: client) }
        .animation(.smooth(duration: 0.3), value: shown.map(\.id))
        .safeAreaInset(edge: .bottom) {
            SearchField(prompt: searchPrompt(for: kind), text: $search, focused: $searching)
                .accessibilityIdentifier("torrents-search")
                .padding(.horizontal, Metrics.gutter)
                .padding(.bottom, 8)
        }
        // Followed: read again every few seconds, only while the screen is shown and the app in front.
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await connection.loadTorrents()
                try? await Task.sleep(for: HomeFollow.period)
            }
        }
        .refreshable { await connection.loadTorrents() }
        .confirmationDialog(
            "Remove “\(removing?.name ?? "")” from \(removing?.clientName ?? "")?",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
            titleVisibility: .visible,
            presenting: removing
        ) { torrent in
            Button("Remove with its files", role: .destructive) { act(.remove, on: torrent) }
            Button("Cancel", role: .cancel) {}
        }
        .failureAlert(asking)
    }

    /// Asks the torrent's download client, its row dimmed meanwhile; refused, why is said.
    private func act(_ action: TorrentAction, on torrent: Torrent) {
        asking.run(torrent.id, failing: torrent.isJob ? action.jobFailureTitle : action.failureTitle) { try await connection.act(action, on: torrent) }
    }

    /// A torrent's actions, in its swipe or its long press. Remove asks first: swiped, it is red without the
    /// destructive role, which would slide the row away before the answer.
    private func buttons(_ actions: [TorrentAction], on torrent: Torrent, swiped: Bool = false) -> some View {
        ForEach(actions, id: \.self) { action in
            Button(action.label, systemImage: action.systemImage, role: action == .remove && !swiped ? .destructive : nil) {
                if action == .remove { removing = torrent } else { act(action, on: torrent) }
            }
            .tint(action == .remove ? Palette.alert : Palette.transfers)
        }
    }

    private func sortMenu(for kind: TransferKind) -> some View {
        let selection = Binding(get: { kind.sort(sort) }, set: { sort = $0 })
        return Menu {
            Picker("Sort by", selection: selection) {
                ForEach(kind.sorts) { Label($0.label, systemImage: $0.systemImage).tag($0) }
            }
        } label: {
            MenuIcon(systemImage: "arrow.up.arrow.down", label: String(localized: "Sort by \(selection.wrappedValue.label)"))
        }
        .accessibilityIdentifier("sort-torrents")
    }
}

/// One torrent, on its own card: its name, on two lines at most, its bar while it hasn't everything, what it does now, then its size, its
/// ratio and where it announces.
private struct TorrentRow: View {
    let torrent: Torrent
    let namesClient: Bool

    private var color: Color {
        switch torrent.state {
        case .downloading, .seeding: Palette.transfers
        case .paused: Palette.tertiaryText
        case .error: Palette.alert
        }
    }

    var body: some View {
        TransferRow(name: torrent.wrappingName) {
            if let progress = torrent.displayProgress {
                ProgressBar(value: progress, color: color)
                    .padding(.vertical, 4)
            }
            HStack(spacing: 6) {
                if torrent.isProcessing, !torrent.showsProgress, torrent.jobStage != .waiting {
                    ProgressView().controlSize(.small).accessibilityHidden(true)
                }
                Text(torrent.stateLine)
            }
            .font(QuaiFont.subheadline.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(torrent.state == .error ? Palette.alert : Palette.secondaryText)
            .rolls(with: torrent.stateLine)
            Text(torrent.detail(namesClient: namesClient))
                .font(QuaiFont.caption)
                .monospacedDigit()
                .foregroundStyle(Palette.tertiaryText)
        }
    }
}

struct TransferRow<Content: View>: View {
    let name: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(name)
                .font(QuaiFont.bodyEmphasized)
                .foregroundStyle(Palette.primaryText)
                .lineLimit(2)
            content
        }
        .padding(Metrics.tilePadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
