import SwiftUI

typealias Release = Components.Schemas.Release
typealias Releases = Components.Schemas.Releases

extension Components.Schemas.Release: Identifiable {
    var id: String { guid }

    /// What names it to Radarr or Sonarr, and whether it may replace the file on disk.
    func grab(replacing: Bool) -> Components.Schemas.GrabRelease {
        .init(guid: guid, indexerId: indexerId, replace: replacing ? true : nil)
    }
}

extension String {
    /// A file's or a release's name, free to go to the next line after each of its dots.
    var breakingAfterDots: String { replacingOccurrences(of: ".", with: ".\u{200B}") }
}

extension Releases {
    /// "3 packs left out", and why; nil with none, or from a Quai Home that doesn't count them.
    var packsNotice: (title: String, reason: String)? {
        guard let packsLeftOut, packsLeftOut > 0 else { return nil }
        let reason = packsLeftOut == 1
            ? String(localized: "It also holds other episodes, which aren't missing.")
            : String(localized: "They also hold other episodes, which aren't missing.")
        return (String(localized: "\(packsLeftOut) packs left out"), reason)
    }

    /// "42 releases · Best first", "12 of 42 releases · Score" while the rejected are hidden.
    func line(shown: Int, by sort: ReleaseSort) -> String {
        let all = String(localized: "\(items.count) releases")
        let count = shown == items.count ? all : String(localized: "\(shown) of \(all)")
        return "\(count) · \(sort.label)"
    }

    /// What to confirm before grabbing a release: that it replaces a file, that something is already
    /// downloading, that the service rejected it, or several at once. Nil: grabbed at once.
    func question(grabbing release: Release, from service: String) -> String? {
        let why = release.rejections.joined(separator: " · ")
        let rejected = why.isEmpty ? String(localized: "\(service) rejected it") : String(localized: "\(service) rejected it: \(why)")
        let rejection = release.rejected ? rejected : nil
        let doubled = downloading == true ? String(localized: "\(service) is already downloading one.") : nil
        let replacement = replaces == true ? String(localized: "It replaces the file on disk.") : nil
        let reasons = [replacement, doubled, rejection].compactMap(\.self)
        return reasons.isEmpty ? nil : reasons.joined(separator: "\n")
    }
}

extension Release {
    /// "Score +1500", "Score 0", "Score -50"; nil when the service gives none.
    var scoreLabel: String? {
        guard let score = customFormatScore else { return nil }
        let signed = "\(score > 0 ? "+" : "")\(score)"
        return String(localized: "Score \(signed)")
    }

    /// Its name, which a line may break after a dot: it has no space, and would break inside a word.
    var brokenTitle: String { title.breakingAfterDots }

    /// One figure of its row: its symbol and its value, and what VoiceOver says.
    struct Figure: Equatable {
        let systemImage: String
        let value: String
        let spoken: String
    }

    /// Its seeders (none on Usenet), its size and its age.
    var figures: [Figure] {
        let size = Format.bytes(sizeBytes)
        let age = ageHours * 3600
        let old = Format.duration(age)
        return [
            seeders.map { Figure(systemImage: "arrow.up", value: "\($0)", spoken: String(localized: "\($0) seeders")) },
            Figure(systemImage: "internaldrive", value: size, spoken: size),
            Figure(systemImage: "clock", value: Format.duration(age, short: true), spoken: String(localized: "\(old) old")),
        ].compactMap(\.self)
    }

    /// "YggTorrent · English, French", "NZBgeek · Usenet · English"
    var origin: String {
        [indexer, _protocol == "usenet" ? "Usenet" : "", languages.joined(separator: ", ")]
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// The orders an interactive search's releases are listed in.
enum ReleaseSort: String, CaseIterable, Identifiable {
    case best, score, quality, seeders, largest, smallest, newest
    static let storageKey = "releaseSort"
    var id: Self { self }

    var label: String {
        switch self {
        case .best: String(localized: "Best first")
        case .score: String(localized: "Score")
        case .quality: String(localized: "Quality")
        case .seeders: String(localized: "Seeders")
        case .largest: String(localized: "Largest")
        case .smallest: String(localized: "Smallest")
        case .newest: String(localized: "Newest")
        }
    }

    var systemImage: String {
        switch self {
        case .best: "wand.and.stars"
        case .score: "number"
        case .quality: "sparkles.tv"
        case .seeders: "arrow.up.circle"
        case .largest: "arrow.up.left.and.arrow.down.right"
        case .smallest: "arrow.down.right.and.arrow.up.left"
        case .newest: "clock"
        }
    }

    /// `best` is the order Quai Home gives: Radarr's or Sonarr's, the rejected last. The others keep it
    /// for ties; a release that doesn't say (a score, its seeders) goes last.
    func sorted(_ releases: [Release]) -> [Release] {
        guard self != .best else { return releases }
        let ranked = releases.enumerated().map { (release: $0.element, rank: rank(of: $0.element), place: $0.offset) }
        let ordered = ranked.sorted { left, right in
            left.rank == right.rank ? left.place < right.place : left.rank > right.rank
        }
        return ordered.map(\.release)
    }

    /// The higher, the sooner.
    private func rank(of release: Release) -> Double {
        func known(_ value: Int?) -> Double { value.map(Double.init) ?? -.infinity }
        return switch self {
        case .best: 0
        case .score: known(release.customFormatScore)
        case .quality: known(release.qualityWeight)
        case .seeders: known(release.seeders)
        case .largest: release.sizeBytes
        case .smallest: -release.sizeBytes
        case .newest: -release.ageHours
        }
    }
}

/// An interactive search (GLOSSARY): what it is for, the releases found and the one being grabbed.
/// It outlives its page's views: made anew by iOS, they would ask every indexer again and drop the
/// question being asked.
@MainActor @Observable
final class InteractiveSearch: Identifiable {
    /// The fix's id, or the library id of the movie, the season or the episode.
    nonisolated let id: String
    /// "Dune", "Severance · S02E09"
    let title: String
    /// "Radarr"
    let serviceName: String
    private let search: () async throws -> Releases
    private let grab: (Components.Schemas.GrabRelease) async throws -> Void
    private var started = false

    private(set) var releases: Releases?
    private(set) var failure: (title: String, message: String)?
    /// The guid of the release being grabbed.
    private(set) var grabbing: String?
    /// The release asked about before it is grabbed.
    var confirming: Release?
    var hidesRejected = false

    init(
        id: String, title: String, serviceName: String,
        search: @escaping () async throws -> Releases,
        grab: @escaping (Components.Schemas.GrabRelease) async throws -> Void
    ) {
        self.id = id
        self.title = title
        self.serviceName = serviceName
        self.search = search
        self.grab = grab
    }

    /// Asks the indexers, once however often its page appears: it can take up to a minute.
    func start() {
        guard !started else { return }
        started = true
        Task {
            do { releases = try await search() } catch { fail(String(localized: "Couldn't search"), error) }
        }
    }

    /// The releases shown, in this order.
    func shown(by sort: ReleaseSort) -> [Release] {
        sort.sorted((releases?.items ?? []).filter { !hidesRejected || !$0.rejected })
    }

    /// Grabs it at once, or asks first. `done` once it is grabbed.
    func pick(_ release: Release, done: @escaping () -> Void) {
        if releases?.question(grabbing: release, from: serviceName) == nil {
            grab(release, done: done)
        } else {
            confirming = release
        }
    }

    func grab(_ release: Release, done: @escaping () -> Void) {
        grabbing = release.guid
        let picked = release.grab(replacing: releases?.replaces == true)
        Task {
            do {
                try await Felt.result(await grab(picked))
                done()
            } catch {
                fail(String(localized: "Couldn't grab it"), error)
            }
            grabbing = nil
        }
    }

    private func fail(_ title: String, _ error: Error) {
        guard let message = error.message(replacing: failure?.message) else { return }
        failure = (title, message)
    }
}

/// What was grabbed from a title's page since it was opened, by the library id searched for: its searches
/// aren't offered again until the page is opened again. A season's says nothing of each episode: the
/// release picked may bring only one.
struct Grabbed {
    private(set) var ids: Set<String> = []

    mutating func insert(_ id: String) { ids.insert(id) }

    func has(_ id: String) -> Bool { ids.contains(id) }

    /// A season grabbed as one, or each of its missing episodes.
    func has(allOf season: SeasonDetail) -> Bool {
        if has(season.id) { return true }
        let missing = season.listed.filter(season.misses)
        return !missing.isEmpty && missing.allSatisfy { $0.id.map(has) == true }
    }

    /// The whole title: the movie, or every season that misses something.
    func has(allOf detail: TitleDetail) -> Bool {
        if has(detail.id) { return true }
        let wanting = (detail.seasons ?? []).filter { !$0.missing.isEmpty }
        return !wanting.isEmpty && wanting.allSatisfy { has(allOf: $0) }
    }
}

extension View {
    /// The page of an interactive search, open while there is one; `grabbed` is given the search's id.
    /// Over the whole screen: in a sheet over a title's own, iOS makes it again at the first touch, which is lost.
    func interactiveSearchPage(_ search: Binding<InteractiveSearch?>, grabbed: @escaping (String) -> Void = { _ in }) -> some View {
        fullScreenCover(item: search) { opened in
            ReleasesPage(interactive: opened) { grabbed(opened.id) }
        }
    }
}

/// The releases the indexers have for a title: sort them, grab one.
private struct ReleasesPage: View {
    @Bindable var interactive: InteractiveSearch
    let grabbed: () -> Void
    @Environment(\.dismiss) private var dismiss
    @AppStorage(ReleaseSort.storageKey) private var sort = ReleaseSort.best

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let failure = interactive.failure {
                    MessageTile.failure(failure.title, failure.message)
                }
                if let releases = interactive.releases {
                    found(releases)
                } else if interactive.failure == nil {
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
        .toolbar {
            if interactive.releases?.items.isEmpty == false {
                ToolbarItem(placement: .topBarLeading) { sortMenu }
            }
        }
        .sheetBar(String(localized: "Releases"), subtitle: interactive.title)
        .onAppear { interactive.start() }
        .alert(
            "Grab it anyway?",
            isPresented: Binding(get: { interactive.confirming != nil }, set: { if !$0 { interactive.confirming = nil } }),
            presenting: interactive.confirming
        ) { release in
            Button("Grab") { interactive.grab(release, done: done) }
            Button("Cancel", role: .cancel) {}
        } message: { release in
            Text(interactive.releases?.question(grabbing: release, from: interactive.serviceName) ?? "")
        }
    }

    private var sortMenu: some View {
        Menu {
            Picker("Sort by", selection: $sort) {
                ForEach(ReleaseSort.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
            }
            Toggle("Hide rejected", systemImage: "hand.raised", isOn: $interactive.hidesRejected)
        } label: {
            Label("Sort by \(sort.label)", systemImage: "arrow.up.arrow.down").labelStyle(.iconOnly)
        }
        .accessibilityIdentifier("sort-releases")
    }

    @ViewBuilder private func found(_ releases: Releases) -> some View {
        let shown = interactive.shown(by: sort)
        if releases.items.isEmpty {
            MessageTile(
                title: releases.packsNotice?.title ?? String(localized: "No release found"),
                message: releases.packsNotice?.reason ?? String(localized: "No indexer has it right now."),
                systemImage: "magnifyingglass",
                color: Palette.downloads
            )
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text(releases.line(shown: shown.count, by: sort))
                if let notice = releases.packsNotice { Text("\(notice.title). \(notice.reason)") }
            }
            .font(QuaiFont.caption)
            .foregroundStyle(Palette.secondaryText)
            .padding(.horizontal, 4)
        }
        if !shown.isEmpty {
            // Lazy: an indexer can answer hundreds.
            LazyVStack(spacing: 0) {
                ForEach(shown) { release in
                    if release.id != shown.first?.id { Rectangle().fill(Palette.separator).frame(height: 1) }
                    ReleaseRow(release: release, grabbing: interactive.grabbing == release.guid) {
                        interactive.pick(release, done: done)
                    }
                    .disabled(interactive.grabbing != nil)
                }
            }
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        }
    }

    private func done() {
        grabbed()
        dismiss()
    }
}

/// One release: its name, its quality and score, its figures, where from, the custom formats it matches, why it is
/// rejected; Grab at its end.
private struct ReleaseRow: View {
    let release: Release
    let grabbing: Bool
    let grab: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                Text(release.brokenTitle)
                    .accessibilityLabel(release.title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(3)
                FlowLayout(spacing: 6) {
                    badge(release.quality, color: release.rejected ? Palette.secondaryText : Palette.ok)
                    if let score = release.scoreLabel { badge(score, color: scoreColor) }
                }
                FlowLayout(spacing: 14) {
                    ForEach(release.figures, id: \.systemImage) { figure in
                        HStack(spacing: 4) {
                            Image(systemName: figure.systemImage).imageScale(.small).foregroundStyle(Palette.tertiaryText)
                            Text(figure.value).foregroundStyle(Palette.primaryText).monospacedDigit()
                        }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(figure.spoken)
                    }
                }
                .font(.system(.footnote, weight: .medium))
                Text(release.origin)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .oneLineUnlessLarge()
                if let formats = release.customFormats, !formats.isEmpty {
                    Text(formats.joined(separator: ", "))
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                        .oneLineUnlessLarge()
                }
                if release.rejected {
                    Text(release.rejections.isEmpty ? String(localized: "Rejected") : release.rejections.joined(separator: "\n"))
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.wantedText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button(action: grab) {
                Group {
                    if grabbing {
                        ProgressView()
                    } else {
                        Image(systemName: "arrow.down.circle.fill")
                            .font(.system(size: 28))
                            .symbolRenderingMode(.hierarchical)
                            .foregroundStyle(release.rejected ? Palette.secondaryText : Palette.accent)
                    }
                }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Grab \(release.title)")
        }
        .padding(.leading, 14)
        .padding(.trailing, 8)
        .padding(.vertical, 12)
    }

    private var scoreColor: Color {
        let score = release.customFormatScore ?? 0
        return score > 0 ? Palette.ok : score < 0 ? Palette.alert : Palette.secondaryText
    }

    private func badge(_ text: String, color: Color) -> some View {
        Badge(text: text, fill: color == Palette.secondaryText ? Palette.raised : color.opacity(0.18), color: color)
    }
}
