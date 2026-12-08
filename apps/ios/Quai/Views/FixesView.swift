import SwiftUI

typealias Fix = Components.Schemas.Fix
typealias FixRelease = Components.Schemas.Release

extension Components.Schemas.Fix: Identifiable {}

extension Components.Schemas.Release: Identifiable {
    var id: String { guid }
}

extension Components.Schemas.Fix {
    /// The kind's symbol and color, as in the mockups.
    var symbol: (name: String, color: Color) {
        switch kind {
        case .plannedDeletion: ("trash", Palette.toFix)
        case .stuckRemoval: ("xmark.bin", Palette.downloads)
        case .noSource: ("magnifyingglass", Palette.downloads)
        case .notMonitored: ("eye.slash", Palette.downloads)
        case .importBlocked: ("exclamationmark.triangle", Palette.alert)
        case .lowRatio: ("arrow.up.arrow.down", Palette.toFix)
        case .ratioBack: ("arrow.up.arrow.down", Palette.accent)
        }
    }

    /// About a tracker rather than a title: no poster, the tracker's symbol.
    var isAboutTracker: Bool { kind == .lowRatio || kind == .ratioBack }

    var serviceName: String { service.name }

    /// "Up will be deleted in 5 days", "The Wild Robot may leave the queue in 4 min", "Runner, still without a file",
    /// "Spring isn't monitored", "Import blocked · Mouse", "V3X's ratio is under 1.00", "C411's ratio is back: 1.14"
    var headline: String {
        headline(locale: .current)
    }

    func headline(locale: Locale) -> String {
        switch kind {
        case .plannedDeletion:
            let verb = deletion?.operation == .move ? "moved" : "deleted"
            return "\(title) will be \(verb) \(Fix.when(deletion?.deletesAt ?? 0))"
        case .stuckRemoval:
            return "\(title) may leave the queue \(Fix.soon(removal?.removesAt))"
        case .noSource:
            return "\(title), still without a file"
        case .notMonitored:
            return "\(title) isn't monitored"
        case .importBlocked:
            return "Import blocked · \(title)"
        case .lowRatio:
            return "\(title)'s ratio is under \(Format.ratio(ratio?.threshold ?? 1, locale: locale))"
        case .ratioBack:
            return ratio.map { "\(title)'s ratio is back: \(Format.ratio($0.ratio, locale: locale))" } ?? "\(title)'s ratio is back"
        }
    }

    /// "Radarr · No release grabbed since it was added · for 3 h", "Cleanuparr · Stalled, no progress · 2 of 3 strikes";
    /// a tracker's: its reason, then its own warning or when Quai disabled it.
    var detail: String {
        detail(locale: .current, timeZone: .current)
    }

    func detail(locale: Locale, timeZone: TimeZone) -> String {
        if isAboutTracker { return trackerDetail(locale: locale, timeZone: timeZone) }
        var parts = [serviceName, reason]
        if kind == .noSource, let since {
            parts.append("for " + Fix.elapsed(since))
        }
        if kind == .stuckRemoval, let removal {
            parts.append("\(removal.strikes) of \(removal.maxStrikes) strikes")
        }
        return parts.joined(separator: " · ")
    }

    /// What the headline doesn't say: "0.82 now. V3X warns at 0.70. Disabled, Radarr and Sonarr stop
    /// downloading from it.", "Over 1.10 again. Disabled by Quai on Nov 28."
    private func trackerDetail(locale: Locale, timeZone: TimeZone) -> String {
        guard let ratio else { return reason }
        var sentences: [String] = []
        if kind == .lowRatio {
            sentences.append("\(Format.ratio(ratio.ratio, locale: locale)) now.")
            if let warning = ratio.trackerWarning {
                sentences.append("\(title) warns at \(Format.ratio(warning, locale: locale)).")
            }
            sentences.append("Once disabled, Radarr and Sonarr stop downloading from it.")
        } else {
            sentences.append("Over \(Format.ratio(ratio.threshold + 0.1, locale: locale)) again.")
            if let disabledAt = ratio.disabledAt {
                sentences.append("Disabled by Quai on \(Date(timeIntervalSince1970: disabledAt / 1000).day(locale: locale, timeZone: timeZone)).")
            }
        }
        return sentences.joined(separator: " ")
    }

    func offers(_ action: Components.Schemas.FixAction) -> Bool { actions.contains(action) }

    private static func when(_ deletesAt: Double) -> String {
        let left = deletesAt - Date.now.timeIntervalSince1970
        if left <= 0 { return "at the next cleanup" }
        if left < 86_400 { return "within a day" }
        let days = Int((left / 86_400).rounded())
        return days == 1 ? "tomorrow" : "in \(days) days"
    }

    /// When Cleanuparr strikes next: its next queue cleaning, minutes or hours away.
    private static func soon(_ removesAt: Double?) -> String {
        guard let removesAt else { return "at Cleanuparr's next strike" }
        let minutes = Int(((removesAt - Date.now.timeIntervalSince1970) / 60).rounded(.up))
        if minutes <= 1 { return "within a minute" }
        if minutes < 120 { return "in \(minutes) min" }
        return "in \(minutes / 60) h"
    }

    private static func elapsed(_ since: Double) -> String {
        let minutes = max(0, Int((Date.now.timeIntervalSince1970 - since) / 60))
        if minutes < 60 { return "\(minutes) min" }
        if minutes < 2880 { return "\(minutes / 60) h" }
        return "\(minutes / 1440) days"
    }
}

extension Components.Schemas.FixService {
    /// The service as the app names it.
    var name: String {
        switch self {
        case .radarr: "Radarr"
        case .sonarr: "Sonarr"
        case .reclaimerr: "Reclaimerr"
        case .cleanuparr: "Cleanuparr"
        case .prowlarr: "Prowlarr"
        }
    }
}

/// What a card opens over the list.
private enum FixSheet: Identifiable {
    case releases(Fix)
    case importing(Fix)
    case monitoring(Fix)

    var id: String {
        switch self {
        case let .releases(fix): "releases-\(fix.id)"
        case let .importing(fix): "import-\(fix.id)"
        case let .monitoring(fix): "monitor-\(fix.id)"
        }
    }
}

/// The To fix screen: one card per problem, each with its one-tap fixes.
struct FixesView: View {
    @Environment(Connection.self) private var connection
    @State private var sheet: FixSheet?
    @State private var working: String?
    @State private var failure: String?

    private var items: [Fix] { connection.fixes?.items ?? [] }

    private var summary: String? {
        guard let fixes = connection.fixes else { return nil }
        if fixes.items.isEmpty { return "Nothing to fix" }
        return "\(fixes.items.count) to fix · each settled in one tap"
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "To fix", subtitle: summary)
        } content: {
            if let error = connection.fixesError {
                MessageTile(title: "Can't load the list", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            if let fixes = connection.fixes, !fixes.unavailable.isEmpty {
                Text(unavailableNote(fixes.unavailable, since: fixes.unavailableSince ?? []))
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 4)
            }
            if connection.awaits(connection.fixes, failure: connection.fixesError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if connection.fixes != nil, items.isEmpty {
                MessageTile(
                    title: "All clear",
                    message: "Nothing to fix.",
                    systemImage: "checkmark.seal.fill",
                    color: Palette.ok
                )
            }
            ForEach(items) { fix in
                FixCard(fix: fix, busy: working == fix.id) { action in perform(action, on: fix) }
            }
        }
        .refreshable { await connection.loadFixes(now: true) }
        .task { await connection.loadFixes() }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case let .releases(fix):
                ReleasesSheet(fix: fix)
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            case let .importing(fix):
                ImportSheet(fix: fix)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            case let .monitoring(fix):
                MonitorSheet(fix: fix)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
        }
        .alert("Couldn't fix it", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
    }

    private func perform(_ action: FixCardAction, on fix: Fix) {
        switch action {
        case .keep: run(fix) { try await connection.keep(fix) }
        case .monitor:
            // A series asks which seasons; a movie is monitored at once.
            if let seasons = fix.seasons, !seasons.isEmpty {
                sheet = .monitoring(fix)
            } else {
                run(fix) { try await connection.monitor(fix, seasons: nil) }
            }
        case .delete: run(fix) { try await connection.deleteTitle(fix) }
        case .letGo: run(fix) { try await connection.letGo(fix) }
        case let .ignoreAndWait(days): run(fix) { try await connection.ignoreAndWait(fix, days: days) }
        case .searchReleases: sheet = .releases(fix)
        case .importAnyway: sheet = .importing(fix)
        case let .remove(blocklist): run(fix) { try await connection.removeDownload(fix, blocklist: blocklist) }
        case .disable, .enable: switchIndexer(action, of: fix)
        }
    }

    /// Low ratio's Disable, Ratio back's Enable: the tracker's indexer in Prowlarr.
    private func switchIndexer(_ action: FixCardAction, of fix: Fix) {
        if case .disable = action {
            run(fix) { try await connection.disable(fix) }
        } else {
            run(fix) { try await connection.enable(fix) }
        }
    }

    private func run(_ fix: Fix, _ work: @escaping @MainActor () async throws -> Void) {
        working = fix.id
        Task {
            do { try await work() } catch { failure = error.message(replacing: failure) }
            working = nil
        }
    }

    /// A silent service keeps the problems it had: the note says since when it is silent.
    private func unavailableNote(_ services: [Components.Schemas.FixService], since: [Components.Schemas.UnavailableSince]) -> String {
        services.map { service in
            guard let at = since.first(where: { $0.service == service })?.since else {
                return "\(service.name) didn't answer: its problems may be missing. Pull to try again."
            }
            let time = Date(timeIntervalSince1970: at).formatted(date: .omitted, time: .shortened)
            return "\(service.name) didn't answer since \(time): its problems are as they were then. Pull to try again."
        }
        .joined(separator: "\n")
    }
}

enum FixCardAction {
    case keep, letGo, searchReleases, importAnyway, monitor
    /// A tracker's indexer in Prowlarr: Low ratio disables it, Ratio back enables it again.
    case disable, enable
    /// Confirmed on the card, like Remove.
    case delete
    /// Confirmed on the card: the dialog points at its Remove button.
    case remove(blocklist: Bool)
    /// `nil`: until a release is grabbed.
    case ignoreAndWait(days: Int?)
}

/// The title's poster with the kind's symbol on its corner; the symbol alone without a poster.
struct FixPoster: View {
    let fix: Fix
    var width: CGFloat = 52
    var fallbackSize: CGFloat = 34

    /// A thumbnail too small for a badge goes without.
    private var badge: (systemImage: String, color: Color)? {
        guard width >= 40 else { return nil }
        return (systemImage: fix.symbol.name, color: fix.symbol.color)
    }

    var body: some View {
        if fix.isAboutTracker {
            // A tracker has no poster: its symbol in a square tinted with the kind's color.
            Image(systemName: fix.symbol.name)
                .font(.system(size: width * 0.4, weight: .semibold))
                .foregroundStyle(fix.symbol.color)
                .frame(width: width, height: width)
                .background(fix.symbol.color.opacity(0.16), in: RoundedRectangle(cornerRadius: width * 0.24, style: .continuous))
                .accessibilityHidden(true)
        } else {
            PosterThumbnail(url: PosterSize.small.url(fix.posterUrl), width: width, cornerRadius: width * 0.2, badge: badge) {
                SymbolSquare(systemImage: fix.symbol.name, color: fix.symbol.color, size: fallbackSize)
            }
        }
    }
}

/// One problem: its poster, what's wrong, and its buttons (the main one in the accent).
private struct FixCard: View {
    let fix: Fix
    let busy: Bool
    let act: (FixCardAction) -> Void
    @State private var confirmingRemove = false
    @State private var confirmingDelete = false

    var body: some View {
        Card(spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                FixPoster(fix: fix)
                VStack(alignment: .leading, spacing: 3) {
                    Text(fix.headline)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(fix.detail)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                if busy { ProgressView() }
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: 8) { buttons }
                .disabled(busy)
        }
    }

    @ViewBuilder private var buttons: some View {
        switch fix.kind {
        case .plannedDeletion, .stuckRemoval:
            if fix.offers(.keep) { Button("Keep") { act(.keep) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.letGo) { Button("Let it go") { act(.letGo) }.buttonStyle(FixButtonStyle(prominent: false)) }
        case .noSource:
            if fix.offers(.searchReleases) { Button("Search releases") { act(.searchReleases) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.ignoreAndWait) {
                Menu {
                    Button("Until a release is grabbed") { act(.ignoreAndWait(days: nil)) }
                    Button("For a day") { act(.ignoreAndWait(days: 1)) }
                    Button("For a week") { act(.ignoreAndWait(days: 7)) }
                } label: {
                    Text("Ignore and wait").modifier(FixButtonLabel(prominent: false))
                }
            }
        case .notMonitored:
            if fix.offers(.monitor) { Button("Monitor") { act(.monitor) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.delete) { deleteButton }
            if fix.offers(.letGo) { Button("Let it go") { act(.letGo) }.buttonStyle(FixButtonStyle(prominent: false)) }
        case .importBlocked:
            if fix.offers(.importAnyway) { Button("Import anyway") { act(.importAnyway) }.buttonStyle(FixButtonStyle()) }
            if fix.offers(.remove) { removeButton }
        case .lowRatio:
            if fix.offers(.disable) { Button("Disable") { act(.disable) }.buttonStyle(FixButtonStyle()) }
        case .ratioBack:
            if fix.offers(.enable) { Button("Enable") { act(.enable) }.buttonStyle(FixButtonStyle()) }
        }
    }
}

extension FixCard {
    /// Like Remove, confirmed in a dialog hung on the button.
    private var deleteButton: some View {
        Button("Delete") { confirmingDelete = true }
            .buttonStyle(FixButtonStyle(prominent: false))
            .confirmationDialog("Delete from \(fix.serviceName)?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { act(.delete) }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Its files, if any, stay on the disk. It can be requested again later.")
            }
    }

    /// Attached to the button itself: on iOS 26 the dialog is a popover pointing at the view it hangs on.
    private var removeButton: some View {
        Button("Remove") { confirmingRemove = true }
            .buttonStyle(FixButtonStyle(prominent: !fix.offers(.importAnyway)))
            .confirmationDialog("Remove this download?", isPresented: $confirmingRemove, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { act(.remove(blocklist: false)) }
                Button("Remove and blocklist", role: .destructive) { act(.remove(blocklist: true)) }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Blocklisting keeps \(fix.serviceName) from grabbing it again.")
            }
    }
}

/// A card's capsule button: 40 pt, the accent for the main action, raised for the others.
struct FixButtonStyle: ButtonStyle {
    var prominent = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .modifier(FixButtonLabel(prominent: prominent))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

struct FixButtonLabel: ViewModifier {
    var prominent: Bool

    func body(content: Content) -> some View {
        content
            .font(.system(size: 14, weight: .semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 40)
            .foregroundStyle(prominent ? Palette.onAccent : Palette.primaryText)
            .background(prominent ? Palette.accent : Palette.raised, in: Capsule())
            .contentShape(Capsule())
    }
}

/// A sheet's title row, with its close button.
struct SheetHeader: View {
    let title: String
    let subtitle: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(QuaiFont.title).tracking(-0.3).foregroundStyle(Palette.primaryText)
                Text(subtitle).font(QuaiFont.subheadline).foregroundStyle(Palette.secondaryText)
            }
            Spacer(minLength: 12)
            GlassIconButton(systemImage: "xmark", label: "Close") { dismiss() }
        }
    }
}

/// The releases the indexers have for a title without a file; Grab one.
private struct ReleasesSheet: View {
    let fix: Fix
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var releases: [FixRelease]?
    @State private var failure: String?
    @State private var grabbing: String?
    @State private var confirming: FixRelease?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                SheetHeader(title: "Releases", subtitle: fix.title)
                if let failure {
                    MessageTile(title: "Couldn't search", message: failure, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                }
                if let releases {
                    if releases.isEmpty {
                        MessageTile(
                            title: "No release found",
                            message: "No indexer has it right now.",
                            systemImage: "magnifyingglass",
                            color: Palette.downloads
                        )
                    }
                    ForEach(releases) { release in
                        ReleaseRow(release: release, grabbing: grabbing == release.guid) {
                            if release.rejected { confirming = release } else { grab(release) }
                        }
                        .disabled(grabbing != nil)
                    }
                } else if failure == nil {
                    VStack(spacing: 10) {
                        ProgressView()
                        Text("Asking the indexers…")
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.secondaryText)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 40)
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .task {
            do { releases = try await connection.releases(fix) } catch { failure = error.message(replacing: failure) }
        }
        .alert(
            "Grab it anyway?",
            isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
            presenting: confirming
        ) { release in
            Button("Grab") { grab(release) }
            Button("Cancel", role: .cancel) {}
        } message: { release in
            Text("\(fix.serviceName) rejected it: \(release.rejections.joined(separator: " · "))")
        }
    }

    private func grab(_ release: FixRelease) {
        grabbing = release.guid
        Task {
            do {
                try await connection.grab(release, for: fix)
                dismiss()
            } catch {
                failure = error.message(replacing: failure)
            }
            grabbing = nil
        }
    }
}

/// One release: its name, where from, how big, and its Grab button.
private struct ReleaseRow: View {
    let release: FixRelease
    let grabbing: Bool
    let grab: () -> Void

    private var facts: String {
        var parts = [release.indexer]
        if !release.languages.isEmpty { parts.append(release.languages.joined(separator: ", ")) }
        parts.append(Format.bytes(release.sizeBytes))
        if let seeders = release.seeders { parts.append("\(seeders) seeders") }
        parts.append(release.ageHours < 24 ? "\(Int(release.ageHours)) h" : "\(Int(release.ageHours / 24)) d")
        return parts.joined(separator: " · ")
    }

    var body: some View {
        Card(spacing: 8) {
            Text(release.title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(3)
            HStack(spacing: 8) {
                Badge(
                    text: release.quality,
                    fill: release.rejected ? Palette.raised : Palette.accent.opacity(0.18),
                    color: release.rejected ? Palette.secondaryText : Palette.accent
                )
                Text(facts)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(2)
            }
            if let rejection = release.rejections.first {
                Text(rejection)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.wantedText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button(action: grab) {
                if grabbing { ProgressView().tint(Palette.onAccent) } else { Text("Grab") }
            }
            .buttonStyle(FixButtonStyle(prominent: !release.rejected))
        }
    }
}

/// Monitor a series: its seasons with aired episodes missing, all checked; Sonarr monitors those left checked and searches them.
private struct MonitorSheet: View {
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
                SheetHeader(title: "Monitor", subtitle: fix.title)
                if let failure {
                    MessageTile(title: "Couldn't monitor", message: failure, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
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
                        .frame(minHeight: 56)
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
    }

    private func runMonitor() {
        monitoring = true
        Task {
            do {
                try await connection.monitor(fix, seasons: chosen.sorted())
                dismiss()
            } catch {
                failure = error.message(replacing: failure)
            }
            monitoring = false
        }
    }
}

/// Import anyway: the download's files, why they were refused, and the episode to choose.
private struct ImportSheet: View {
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
                SheetHeader(title: "Import anyway", subtitle: fix.title)
                if let failure {
                    MessageTile(title: "Couldn't import", message: failure, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
                }
                if let preview {
                    ForEach(preview.files, id: \.file) { file in
                        Card(spacing: 8) {
                            Text(file.file)
                                .font(.system(size: 14, weight: .semibold))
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
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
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
                try await connection.importDownload(fix, episodes: chosen)
                dismiss()
            } catch {
                failure = error.message(replacing: failure)
            }
            importing = false
        }
    }
}
