import SwiftUI

/// Transfers (GLOSSARY): every torrent of the home's download clients, with what each does now,
/// followed (GLOSSARY: Follow) while the screen is shown. Filtered to what downloads, seeds or is
/// stopped, searched at its foot, sorted from its menu; opened from a title's page, on that title's torrents alone. A tap
/// on a torrent pauses it, resumes it, or removes it from its client with its files.
struct TransfersView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(TorrentSort.storageKey) private var sort = TorrentSort.activity
    @State private var filter = TorrentFilter.all
    @State private var focus: TorrentFocus?
    @State private var search = ""
    @FocusState private var searching: Bool
    /// The torrent an action is asked of, until its download client answered.
    @State private var working: String?
    /// The torrent Remove was chosen for, until confirmed.
    @State private var removing: Torrent?
    @State private var failureTitle = ""
    @State private var failure: String?

    /// `focus`: the title whose torrents are shown alone, until its chip is taken off.
    init(focus: TorrentFocus? = nil) { _focus = State(initialValue: focus) }

    private var read: Torrents? { connection.torrents }
    private var torrents: [Torrent] { read?.torrents ?? [] }

    var body: some View {
        let shown = torrents.shown(filter, focus: focus, search: search, by: sort)
        Screen {
            ScreenHeader(title: "Transfers", subtitle: read.map(\.torrents.summary)) {
                MenuCapsule { sortMenu }
            }
        } content: {
            if let focus {
                FilterChip(title: focus.title) { self.focus = nil }
                    .accessibilityIdentifier("torrents-focus")
            }
            SegmentedPicker(title: "Show", selection: $filter, options: TorrentFilter.allCases, label: \.title)
            if let error = connection.torrentsError {
                MessageTile.failure("Can't read the torrents", error)
            }
            if let unavailable = read?.unavailableLine {
                ScreenNote(unavailable)
            }
            if connection.awaits(read, failure: connection.torrentsError) {
                ScreenLoading()
            } else if read != nil, shown.isEmpty {
                MessageTile(title: "No torrent", message: filter.noneLine(search: search), systemImage: "arrow.up.arrow.down", color: Palette.transfers)
            }
            if !shown.isEmpty {
                // Lazy: a home seeds hundreds.
                let namesClient = torrents.namesClient
                LazyVStack(spacing: 0) {
                    ForEach(shown) { torrent in
                        if torrent.id != shown.first?.id { Rectangle().fill(Palette.separator).frame(height: 1) }
                        Menu {
                            ForEach(torrent.actions, id: \.self) { action in
                                Button(action.label, systemImage: action.systemImage, role: action == .remove ? .destructive : nil) {
                                    if action == .remove { removing = torrent } else { act(action, on: torrent) }
                                }
                            }
                        } label: {
                            TorrentRow(torrent: torrent, namesClient: namesClient)
                                .opacity(working == torrent.id ? 0.4 : 1)
                        }
                        .buttonStyle(.plain)
                        .disabled(working != nil)
                    }
                }
                .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
                .animation(.smooth(duration: 0.3), value: shown.map(\.id))
            }
        }
        .safeAreaInset(edge: .bottom) {
            SearchField(prompt: "Search torrents", text: $search, focused: $searching)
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
        .failureAlert(failureTitle, failure: $failure)
    }

    /// Asks the torrent's download client, its row dimmed meanwhile; refused, why is said.
    private func act(_ action: TorrentAction, on torrent: Torrent) {
        working = torrent.id
        Task {
            do {
                try await connection.act(action, on: torrent)
            } catch {
                failureTitle = action.failureTitle
                failure = error.quaiMessage
            }
            working = nil
        }
    }

    private var sortMenu: some View {
        Menu {
            Picker("Sort by", selection: $sort) {
                ForEach(TorrentSort.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
            }
        } label: {
            MenuIcon(systemImage: "arrow.up.arrow.down", label: "Sort by \(sort.label)")
        }
        .accessibilityIdentifier("sort-torrents")
    }
}

/// One torrent, the label of its menu: its name on one line, cut when too long, its bar while it hasn't everything, what it does now, then its size, its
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
        VStack(alignment: .leading, spacing: 4) {
            Text(torrent.name)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
            if torrent.showsProgress {
                ProgressBar(value: torrent.progress, color: color, height: 4)
                    .padding(.vertical, 2)
            }
            Text(torrent.stateLine)
                .font(QuaiFont.caption.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(torrent.state == .error ? Palette.alert : Palette.secondaryText)
                .rolls(with: torrent.stateLine)
            Text(torrent.detail(namesClient: namesClient))
                .font(QuaiFont.caption)
                .monospacedDigit()
                .foregroundStyle(Palette.tertiaryText)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
