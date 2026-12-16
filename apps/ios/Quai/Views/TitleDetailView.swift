import SwiftUI

/// A title of the library, opened from its poster: where it stands, its size, its story; a movie's
/// file, a series' seasons with what each misses; Search now for what Radarr or Sonarr wants,
/// Monitor for a title it doesn't monitor, and for a series, its other seasons to add (or request
/// through Seerr) or its next seasons to follow. Then its title info from Seerr: Cast &
/// Crew, Where to watch, Recommendations, Studios; a face or a poster opens its page in place.
struct TitleDetailView: View {
    let item: LibraryItem
    /// Set on a page pushed in a title's sheet: closes the sheet.
    var closeSheet: (() -> Void)?
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var adding: SearchResult?
    /// The series' id while the add flow works on it.
    @State private var working: String?
    @State private var monitoring = false
    @State private var notice: String?
    @State private var noticeTitle = "Added"
    @State private var failure: String?
    @State private var failureTitle = "Couldn't monitor it"
    /// Read when the page opens: nil until then, or when it couldn't be.
    @State private var detail: TitleDetail?
    @State private var detailError: String?
    /// The id (the title's, or a season's) whose Search now runs, and those that ran.
    @State private var searching: String?
    @State private var searched: Set<String> = []
    /// What Seerr says of it (GLOSSARY: title info): nil until read, or when it can't be.
    @State private var info: TitleInfo?

    /// The series to request more seasons of, when Quai Home reaches Seerr.
    private var requestable: SearchResult? {
        connection.reaches(.seerr) ? item.seerrSeries : nil
    }

    private var statusLine: (text: String, color: Color) {
        switch item.status {
        case .available:
            if let have = item.episodes?.have, have > 0 {
                return ("Available · \(have == 1 ? "1 episode" : "\(have) episodes") on disk", Palette.ok)
            }
            return ("Available", Palette.ok)
        case .downloading:
            return (["Downloading", item.progress.map(Format.percent)].compactMap(\.self).joined(separator: " · "), Palette.downloads)
        case .wanted:
            return (item.kind == .movie ? "Wanted · no file yet" : "Wanted · episodes missing", Palette.wantedText)
        case .notAvailable:
            return (item.kind == .movie ? "Not available · not out yet" : "Nothing missing · nothing to download", Palette.secondaryText)
        case .notMonitored:
            return ("Not monitored", Palette.secondaryText)
        }
    }

    /// "8 of 10 on disk", out of Sonarr's count (monitored aired episodes, plus every one with a
    /// file); nil when that count is 0.
    private var episodesLine: String? {
        guard let episodes = item.episodes, episodes.total > 0 else { return nil }
        return "\(episodes.have) of \(episodes.total) on disk"
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if closeSheet == nil {
                    HStack {
                        Spacer()
                        GlassIconButton(systemImage: "xmark", label: "Close") { dismiss() }
                    }
                }
                HStack(alignment: .bottom, spacing: 16) {
                    Poster(url: item.posterThumbnail, title: item.title, cornerRadius: 14)
                        .frame(width: 104)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(item.title)
                            .font(QuaiFont.title)
                            .tracking(-0.3)
                            .foregroundStyle(Palette.primaryText)
                            .lineLimit(3)
                        Text([item.caption, item.runtimeLabel, Rating.label(info?.rating)].compactMap(\.self).joined(separator: " · "))
                            .font(.system(size: 14))
                            .foregroundStyle(Palette.secondaryText)
                        if let genres = item.genres, !genres.isEmpty {
                            Text(genres.prefix(3).joined(separator: ", "))
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Palette.tertiaryText)
                                .lineLimit(1)
                        }
                        Text(statusLine.text)
                            .font(QuaiFont.eyebrow)
                            .foregroundStyle(statusLine.color)
                    }
                    .padding(.bottom, 4)
                }
                if item.status == .downloading, let progress = item.progress {
                    ProgressBar(value: progress, color: Palette.downloads)
                }
                if let tagline = info?.tagline {
                    Tagline(text: tagline)
                }
                if let notice {
                    MessageTile(title: noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
                }
                if detail?.searchable == true {
                    searchNowButton
                }
                if item.status == .notMonitored {
                    monitorButton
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
                GroupedSection {
                    if let episodesLine {
                        ListRow(title: "Episodes", value: episodesLine)
                    }
                    ListRow(title: "On disk", value: item.sizeBytes > 0 ? Format.bytes(item.sizeBytes) : (item.status == .notMonitored ? "Nothing" : "Nothing yet"))
                    if let releaseDay = item.releaseDay.flatMap({ Format.day($0) }) {
                        ListRow(title: "Release day", value: releaseDay)
                    }
                    if let addedAt = item.addedAt {
                        ListRow(title: "Added", value: Date(timeIntervalSince1970: addedAt).formatted(date: .abbreviated, time: .omitted))
                    }
                    ListRow(title: "In", value: item.serviceName)
                }
                if let file = detail?.file {
                    MediaFileSection(file: file)
                }
                if let seasons = detail?.seasons, !seasons.isEmpty {
                    SeasonsSection(seasons: seasons, next: detail?.next, searching: searching, searched: searched) { searchNow($0) }
                }
                if let detailError {
                    Text(detailError)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .padding(.horizontal, 4)
                }
                if let overview = item.overview {
                    Card(spacing: 8) {
                        Text("STORY").font(QuaiFont.eyebrow).foregroundStyle(Palette.secondaryText)
                        Text(overview)
                            .font(QuaiFont.subheadline)
                            .foregroundStyle(Palette.primaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let info {
                    TitleInfoSections(info: info)
                }
                if let webUrls = item.webUrls, !webUrls.isEmpty {
                    GroupedSection {
                        Button {
                            Task { if let page = await connection.siteToOpen(webUrls) { openURL(page) } }
                        } label: {
                            ListRow(title: "Open in \(item.serviceName)", systemImage: "arrow.up.right.square", iconColor: Palette.accent, chevron: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("open-in-service")
                    }
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .posterBackdrop(item.posterThumbnail)
        .addFlow($adding, working: $working) { outcome in
            noticeTitle = outcome.title
            notice = outcome.notice
        }
        .pushedInTitleSheet(closeSheet)
        .task(id: item.id) { await loadDetail() }
        .task(id: item.tmdbId) { await loadInfo() }
        .alert(failureTitle, isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
    }

    /// Monitor (GLOSSARY): a title Radarr or Sonarr doesn't monitor (one added for later), monitored
    /// and searched for: a series, every season with aired episodes missing.
    @ViewBuilder private var monitorButton: some View {
        if monitoring {
            ProgressView().frame(maxWidth: .infinity)
        } else {
            Button("Monitor") { monitor() }
                .buttonStyle(PillButtonStyle(prominent: detail?.searchable != true))
                .accessibilityIdentifier("monitor")
        }
    }

    private func monitor() {
        monitoring = true
        notice = nil
        Task {
            do {
                try await Felt.result { try await connection.monitor(item) }
                noticeTitle = "Monitored"
                notice = "\(item.serviceName) is looking for it, and grabs what it finds as it would on its own."
            } catch {
                failureTitle = "Couldn't monitor it"
                failure = error.message(replacing: failure)
            }
            monitoring = false
        }
    }

    /// Its title info, when Quai Home reaches Seerr and Radarr or Sonarr knows its TMDB id. Nothing
    /// shows when it can't be read: the rest of the page doesn't need it.
    private func loadInfo() async {
        guard connection.reaches(.seerr), let tmdbId = item.tmdbId, tmdbId > 0 else { return }
        info = try? await connection.titleInfo(item.kind, tmdbId: tmdbId)
    }

    private func loadDetail() async {
        do {
            detail = try await connection.titleDetail(item)
            detailError = nil
        } catch where error.isCancellation {
            return
        } catch {
            detailError = "Couldn't read its files: \(error.quaiMessage)"
        }
    }

    /// The title's own Search now: the movie, or every season that misses episodes.
    @ViewBuilder private var searchNowButton: some View {
        if searched.contains(item.id) {
            MessageTile(
                title: "Searching",
                message: "\(item.serviceName) is looking for it on the indexers, and grabs what it finds as it would on its own.",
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
        Task {
            do {
                try await Felt.result { try await connection.searchNow(id) }
                searched.insert(id)
            } catch {
                failureTitle = "Couldn't search"
                failure = error.message(replacing: failure)
            }
            searching = nil
        }
    }
}
