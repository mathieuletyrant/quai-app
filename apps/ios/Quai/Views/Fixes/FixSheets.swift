import SwiftUI

/// Monitor a series: its seasons with aired episodes missing, all checked; Sonarr monitors those left checked and searches them.
struct MonitorSheet: View {
    let fix: Fix
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: Set<Int>
    @State private var failure: String?
    @State private var monitoring = false

    init(fix: Fix) {
        self.fix = fix
        _chosen = State(initialValue: Set((fix.seasons ?? []).map(\.seasonNumber)))
    }

    private var seasons: [Components.Schemas.UnmonitoredSeason] { fix.seasons ?? [] }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let failure {
                    MessageTile.failure("Couldn't monitor", failure)
                }
                if seasons.count > 1 {
                    Button(chosen.count == seasons.count ? "None" : "All") {
                        chosen = chosen.count == seasons.count ? [] : Set(seasons.map(\.seasonNumber))
                    }
                    .font(QuaiFont.subheadline)
                    .tint(.quaiAccent)
                }
                GroupedSection {
                    ForEach(seasons, id: \.seasonNumber) { season in
                        Toggle(isOn: Binding(
                            get: { chosen.contains(season.seasonNumber) },
                            set: { on in if on { chosen.insert(season.seasonNumber) } else { chosen.remove(season.seasonNumber) } }
                        )) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Season \(season.seasonNumber)").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
                                Text(season.missingEpisodes == 1 ? "1 episode missing" : "\(season.missingEpisodes) episodes missing")
                                    .font(QuaiFont.caption)
                                    .foregroundStyle(Palette.secondaryText)
                            }
                        }
                        .tint(.quaiAccent)
                        .padding(.horizontal, 14)
                        .rowHeight(56)
                    }
                }
                Button {
                    runMonitor()
                } label: {
                    if monitoring {
                        ProgressView().tint(Palette.onAccent)
                    } else {
                        Text(chosen.count == 1 ? "Monitor 1 season" : "Monitor \(chosen.count) seasons")
                    }
                }
                .buttonStyle(PillButtonStyle())
                .disabled(chosen.isEmpty || monitoring)
                .opacity(chosen.isEmpty ? 0.5 : 1)
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .sheetBar("Monitor", subtitle: fix.title)
    }

    private func runMonitor() {
        monitoring = true
        Task {
            do {
                try await Felt.result(await connection.monitor(fix, seasons: chosen.sorted()))
                dismiss()
            } catch {
                failure = error.message(replacing: failure)
            }
            monitoring = false
        }
    }
}

/// Import anyway: the download's files, why they were refused, and the episode to choose.
struct ImportSheet: View {
    let fix: Fix
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var preview: Components.Schemas.ImportPreview?
    @State private var failure: String?
    @State private var chosen: [String: Int] = [:]
    @State private var confirming = false
    @State private var importing = false

    private var ready: Bool {
        guard let preview, !preview.files.isEmpty else { return false }
        return preview.files.allSatisfy { !$0.needsEpisodes || chosen[$0.file] != nil }
    }

    private var rejections: String {
        let all = preview?.files.flatMap(\.rejections) ?? []
        var seen = Set<String>()
        return all.filter { seen.insert($0).inserted }.joined(separator: "\n")
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let failure {
                    MessageTile.failure("Couldn't import", failure)
                }
                if let preview {
                    ForEach(preview.files, id: \.file) { file in
                        Card(spacing: 8) {
                            Text(file.file)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Palette.primaryText)
                                .lineLimit(3)
                            if let quality = file.quality {
                                Text(([quality] + file.episodes).joined(separator: " · "))
                                    .font(QuaiFont.caption)
                                    .foregroundStyle(Palette.secondaryText)
                            }
                            ForEach(file.rejections, id: \.self) { rejection in
                                Label(rejection, systemImage: "exclamationmark.triangle")
                                    .font(QuaiFont.caption)
                                    .foregroundStyle(Palette.wantedText)
                            }
                            if file.needsEpisodes {
                                Picker("Choose the episode", selection: Binding(
                                    get: { chosen[file.file] ?? 0 },
                                    set: { chosen[file.file] = $0 == 0 ? nil : $0 }
                                )) {
                                    Text("Choose the episode").tag(0)
                                    ForEach(preview.episodes, id: \.id) { episode in
                                        Text(episodeLabel(episode)).tag(episode.id)
                                    }
                                }
                                .pickerStyle(.menu)
                                .tint(Palette.accent)
                            }
                        }
                    }
                    Button {
                        confirming = true
                    } label: {
                        if importing { ProgressView().tint(Palette.onAccent) } else { Text("Import anyway") }
                    }
                    .buttonStyle(PillButtonStyle())
                    .disabled(!ready || importing)
                    .opacity(ready ? 1 : 0.5)
                } else if failure == nil {
                    ScreenLoading()
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .sheetBar("Import anyway", subtitle: fix.title)
        .task {
            do { preview = try await connection.importPreview(fix) } catch { failure = error.message(replacing: failure) }
        }
        .alert("Import anyway?", isPresented: $confirming) {
            Button("Import") { runImport() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(rejections.isEmpty ? "\(fix.serviceName) imports the files as shown." : "\(fix.serviceName) said:\n\(rejections)")
        }
    }

    private func episodeLabel(_ episode: Components.Schemas.EpisodeChoice) -> String {
        let code = String(format: "S%02dE%02d", episode.seasonNumber, episode.episodeNumber)
        guard let title = episode.title, !title.isEmpty else { return code }
        return "\(code) · \(title)"
    }

    private func runImport() {
        importing = true
        Task {
            do {
                try await Felt.result(await connection.importDownload(fix, episodes: chosen))
                dismiss()
            } catch {
                failure = error.message(replacing: failure)
            }
            importing = false
        }
    }
}
