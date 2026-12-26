import SwiftUI

/// Transfers (GLOSSARY): every torrent of the home's download clients, with what each does now,
/// followed (GLOSSARY: Follow) while the screen is shown. Filtered to what downloads, seeds or is
/// stopped, searched at its foot, sorted from its menu; opened from a title's page, on that title's torrents alone. A swipe
/// on a torrent pauses it or resumes it, or removes it from its client with its files; its long press offers the same.
struct TransfersView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(TorrentSort.storageKey) private var sort = TorrentSort.activity
    @State private var filter = TorrentFilter.all
    @State private var focus: TorrentFocus?
    @State private var search = ""
    @FocusState private var searching: Bool
    /// The torrent Remove was chosen for, until confirmed.
    @State private var removing: Torrent?
    @State private var asking = Asking()

    /// `focus`: the title whose torrents are shown alone, until its chip is taken off.
    init(focus: TorrentFocus? = nil) { _focus = State(initialValue: focus) }

    private var read: Torrents? { connection.torrents }
    private var torrents: [Torrent] { read?.torrents ?? [] }

    var body: some View {
        let shown = torrents.shown(filter, focus: focus, search: search, by: sort)
        Screen(swipeableRows: true) {
            ScreenHeader(title: String(localized: "Transfers"), subtitle: read.map(\.torrents.summary)) {
                MenuCapsule { sortMenu }
            }
        } content: {
            if let focus {
                FilterChip(title: focus.title) { self.focus = nil }
                    .accessibilityIdentifier("torrents-focus")
            }
            SegmentedPicker(title: String(localized: "Show"), selection: $filter, options: TorrentFilter.allCases, label: \.title)
            ReadStates(\.torrents, failing: String(localized: "Can't read the torrents"), isEmpty: shown.isEmpty) {
                if let unavailable = read?.unavailableLine {
                    ScreenNote(unavailable)
                }
            } empty: {
                MessageTile(title: String(localized: "No torrent"), message: filter.noneLine(search: search), systemImage: "arrow.up.arrow.down", color: Palette.transfers)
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
        .animation(.smooth(duration: 0.3), value: shown.map(\.id))
        .safeAreaInset(edge: .bottom) {
            SearchField(prompt: String(localized: "Search torrents"), text: $search, focused: $searching)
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
            "Remove “\(removing?.name ?? "")” from \(ServiceLook.name(removing?.client.rawValue ?? ""))?",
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
        asking.run(torrent.id, failing: action.failureTitle) { try await connection.act(action, on: torrent) }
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

    private var sortMenu: some View {
        Menu {
            Picker("Sort by", selection: $sort) {
                ForEach(TorrentSort.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
            }
        } label: {
            MenuIcon(systemImage: "arrow.up.arrow.down", label: String(localized: "Sort by \(sort.label)"))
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
        VStack(alignment: .leading, spacing: 6) {
            Text(torrent.wrappingName)
                .font(QuaiFont.bodyEmphasized)
                .foregroundStyle(Palette.primaryText)
                .lineLimit(2)
            if torrent.showsProgress {
                ProgressBar(value: torrent.progress, color: color)
                    .padding(.vertical, 4)
            }
            Text(torrent.stateLine)
                .font(QuaiFont.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(torrent.state == .error ? Palette.alert : Palette.secondaryText)
                .rolls(with: torrent.stateLine)
            Text(torrent.detail(namesClient: namesClient))
                .font(QuaiFont.caption)
                .monospacedDigit()
                .foregroundStyle(Palette.tertiaryText)
        }
        .padding(Metrics.tilePadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
