import SwiftUI

/// History has its own search and filter. Taking off its chip leaves the queue as it was.
struct JobHistoryView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.scenePhase) private var scenePhase
    @State private var client: ServiceState?
    @State private var result = JobResult.all
    @State private var search = ""
    @FocusState private var searching: Bool
    private static let pageSize = 25
    @State private var limit = pageSize

    init(client: ServiceState?) {
        _client = State(initialValue: client)
    }

    var body: some View {
        let list = JobHistoryList(connection.jobHistory, client: client)
        let matches = list.matching(result, search: search)
        let unavailable = list.unavailableLine
        let namesClient = list.jobs.namesClient
        let count = list.jobs.count
        Screen {
            ScreenHeader(title: String(localized: "History"), subtitle: count == 0 ? nil : String(localized: "\(count) jobs"))
        } content: {
            if let client {
                FilterChip(title: client.name) { self.client = nil }
            }
            SegmentedPicker(title: String(localized: "Show"), selection: $result, options: JobResult.allCases, label: \.title)
            ReadStates(\.jobHistory, failing: String(localized: "Can't read job history"), isEmpty: list.jobs.showsEmptyMessage(for: matches, unavailable: unavailable)) {
                if let unavailable { ScreenNote(unavailable) }
            } empty: {
                MessageTile(title: String(localized: "No jobs"), message: list.jobs.isEmpty ? String(localized: "The history is empty.") : String(localized: "No jobs match these filters."), systemImage: "clock.arrow.circlepath", color: Palette.transfers)
            }
            ForEach(matches.prefix(limit)) { entry in
                HistoryJobRow(entry: entry, namesClient: namesClient)
            }
            if matches.count > limit {
                Button("Show more") { limit += Self.pageSize }
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        .onChange(of: search) { limit = Self.pageSize }
        .onChange(of: result) { limit = Self.pageSize }
        .onChange(of: client?.id) { limit = Self.pageSize }
        .safeAreaInset(edge: .bottom) {
            SearchField(prompt: "Search history", text: $search, focused: $searching)
                .padding(.horizontal, Metrics.gutter)
                .padding(.bottom, 8)
        }
        .task(id: scenePhase) {
            if scenePhase == .active { await connection.loadJobHistory() }
        }
        .refreshable { await connection.loadJobHistory() }
    }
}

private struct HistoryJobRow: View {
    let entry: HistoryJob
    let namesClient: Bool

    var body: some View {
        TransferRow(name: entry.wrappingName) {
            Label(entry.resultLine, systemImage: entry.job.failure == nil ? "checkmark.circle" : "exclamationmark.triangle")
                .font(QuaiFont.subheadline.weight(.semibold))
                .foregroundStyle(entry.job.failure == nil ? Palette.secondaryText : Palette.alert)
            let detail = [
                entry.job.sizeBytes.map(Format.bytes),
                namesClient ? entry.instance.name : nil,
                entry.job.finishedAt.map { Date(timeIntervalSince1970: $0).formatted(.relative(presentation: .named, unitsStyle: .abbreviated)) },
            ].compactMap(\.self)
            if !detail.isEmpty {
                Text(detail.joined(separator: " · "))
                    .font(QuaiFont.caption)
                    .monospacedDigit()
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
    }
}
