import SwiftUI

typealias TrackerDownload = Components.Schemas.TrackerDownload
typealias DownloadStanding = Components.Schemas.DownloadStanding

extension Components.Schemas.TrackerDownload: Identifiable {
    var id: String { hash }
    var date: Date { Date(timeIntervalSince1970: addedAt / 1000) }

    /// On the ratio's chart, in the lane under its curve.
    var tick: ChartTick {
        ChartTick(id: hash, date: date, color: standing.color, symbol: "arrow.down", ink: Palette.inkOnBright)
    }

    /// Under its name, short enough for one line: "Dec 12 · ↓ 18.2 GB · ↑ 1.1 GB"; a free one took
    /// nothing worth saying, its size stands there: "Dec 12 · 18.2 GB · ↑ 1.1 GB". `spoken`, for
    /// VoiceOver, in words: "Dec 12 · 18.2 GB down · 1.1 GB up".
    func caption(spoken: Bool = false, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        let day = date.day(locale: locale, timeZone: timeZone)
        let (down, up) = (Format.bytes(downloadedBytes), Format.bytes(uploadedBytes))
        let taken = standing == .free ? Format.bytes(sizeBytes) : spoken ? String(localized: "down.bytes", defaultValue: "\(down) down") : "↓ \(down)"
        let sent = spoken ? String(localized: "up.bytes", defaultValue: "\(up) up") : "↑ \(up)"
        return "\(day) · \(taken) · \(sent)"
    }

    /// How much of what it took it has paid back, 0 to 1: its ratio, full once paid back or free.
    var paidBackShare: Double { min(max(ratio ?? 1, 0), 1) }

    /// What it cost the tracker's ratio: "−0.03 ratio"; nil when Quai can't say.
    func effectText(locale: Locale = .current) -> String? {
        ratioEffect.map { String(localized: "\(RatioEffect.text($0, locale: locale)) ratio") }
    }
}

/// A ratio effect (GLOSSARY) in words: hundredths, as the ratio shows; thousandths under one, so a
/// small one doesn't read as nothing.
enum RatioEffect {
    static func text(_ effect: Double, locale: Locale = .current) -> String {
        let sign = effect < 0 ? "−" : "+"
        let digits = abs(effect) < 0.005 ? 3 : 2
        return sign + abs(effect).formatted(.number.precision(.fractionLength(digits)).locale(locale))
    }
}

extension Components.Schemas.DownloadStanding {
    /// "Paid back", "Owing", "Free": the list's tabs.
    var label: String {
        switch self {
        case .paidBack: String(localized: "Paid back")
        case .owing: String(localized: "Owing")
        case .free: String(localized: "Free.standing", defaultValue: "Free")
        }
    }

    var color: Color {
        switch self {
        case .paidBack: Palette.ok
        case .owing: Palette.toFix
        case .free: Palette.tertiaryText
        }
    }
}

extension Collection<Components.Schemas.TrackerDownload> {
    /// GLOSSARY: Owed: what the owing downloads still have to send, together.
    var owedBytes: Double { reduce(0) { $0 + $1.owedBytes } }

    /// Under a tracker's blocks: "179 GB owed"; "All paid back" once nothing is owed; nil
    /// when every one was free, or there is none.
    var owedLine: String? {
        let owed = owedBytes
        if owed > 0 { return String(localized: "\(Format.bytes(owed)) owed") }
        return contains { $0.standing == .paidBack } ? String(localized: "All paid back") : nil
    }

    /// The standings that have any, owing first: the list's tabs.
    var standings: [DownloadStanding] {
        [DownloadStanding.owing, .paidBack, .free].filter { standing in contains { $0.standing == standing } }
    }

    /// The standing the list shows: the one picked while it has any, else the first that has.
    func shown(_ picked: DownloadStanding) -> DownloadStanding {
        let standings = standings
        return standings.contains(picked) ? picked : standings.first ?? picked
    }

    /// Those of one standing, in the list's order: the ones that cost the ratio most first (those
    /// Quai can't say last, the most owed first); free, the largest first.
    func of(_ standing: DownloadStanding) -> [Element] {
        let picked = filter { $0.standing == standing }
        if standing == .free { return picked.sorted { $0.sizeBytes > $1.sizeBytes } }
        return picked.sorted { left, right in
            let (leftCost, rightCost) = (left.ratioEffect ?? 0, right.ratioEffect ?? 0)
            return leftCost == rightCost ? left.owedBytes > right.owedBytes : leftCost < rightCost
        }
    }
}

/// What the Trackers screen shows of each tracker, one at a time: its downloads, its ratio, its bonus points.
enum TrackersMeasure: String, CaseIterable, Identifiable {
    case downloads, ratio, bonusPoints
    var id: Self { self }

    var title: String {
        switch self {
        case .downloads: String(localized: "Downloads")
        case .ratio: String(localized: "Ratio")
        case .bonusPoints: String(localized: "Bonus points")
        }
    }
}

/// What the Home's Trackers tile shows, chosen from its menu and kept on the iPhone: each tracker's
/// downloads this week, or its ratio.
enum TrackersShownAs: String, CaseIterable, Identifiable {
    case downloads, ratio
    static let tileStorageKey = "trackersTileShownAs"
    var id: Self { self }
    var label: String { self == .downloads ? String(localized: "Downloads") : String(localized: "Ratio") }
    var systemImage: String { self == .downloads ? "arrow.down.to.line" : "arrow.up.arrow.down" }
}

/// One line of the Trackers screen: a tracker followed, or a private indexer Quai reads no ratio of
/// whose downloads it counts (GLOSSARY: Tracker downloads). Opens its page. Two are
/// equal only when everything they show is equal. SwiftUI doesn't draw a line again when its entry
/// equals the one before, so by its id alone a line would keep its first state.
enum TrackerEntry: Identifiable, Hashable {
    case tracker(TrackerRatio)
    case indexer(OtherIndexer)

    var id: String {
        switch self {
        case let .tracker(tracker): "tracker-\(tracker.id)"
        case let .indexer(indexer): "indexer-\(Int(indexer.id))"
        }
    }

    var name: String {
        switch self {
        case let .tracker(tracker): tracker.name
        case let .indexer(indexer): indexer.name
        }
    }

    var state: IndexerState? {
        switch self {
        case let .tracker(tracker): tracker.shownState
        case let .indexer(indexer): indexer.indexerState
        }
    }

    /// Nil when Quai can't count them: no download client, or one didn't answer.
    var downloads: [TrackerDownload]? {
        switch self {
        case let .tracker(tracker): tracker.downloads
        case let .indexer(indexer): indexer.downloads
        }
    }

    var ratio: TrackerRatio? {
        if case let .tracker(tracker) = self { return tracker }
        return nil
    }

    /// An indexer without a ratio that is failing or disabled: with no tracker's card to carry it, its
    /// page shows its row, with Test again or Enable.
    var indexerToSettle: OtherIndexer? {
        guard case let .indexer(indexer) = self, let state = indexer.indexerState, state.state != .works else { return nil }
        return indexer
    }
}

extension Components.Schemas.Trackers {
    /// The screen's lines: the trackers followed (the failing first, else in Prowlarr's order), then
    /// the private indexers that gave downloads over the period.
    var entries: [TrackerEntry] {
        ratios.map(TrackerEntry.tracker) + others.filter { !($0.downloads ?? []).isEmpty }.map(TrackerEntry.indexer)
    }

    /// The other indexers left under the lines: those without a download.
    var othersWithoutDownloads: [OtherIndexer] { others.filter { ($0.downloads ?? []).isEmpty } }

    /// What this id's page shows of this answer, the latest: an indexer whose downloads left the period
    /// is no line any more, and still has its page.
    func entry(_ id: String) -> TrackerEntry? {
        (ratios.map(TrackerEntry.tracker) + others.map(TrackerEntry.indexer)).first { $0.id == id }
    }

    /// The download client counted them: the Downloads measure has something to say.
    var countsDownloads: Bool { trackers.contains { $0.downloads != nil } || (otherIndexers ?? []).contains { $0.downloads != nil } }

    /// The Home's tile shows the downloads: chosen from its menu, a download client counted them, and a
    /// line has some to show. Else its rows, never a header alone.
    func tileShowsDownloads(_ shownAs: TrackersShownAs) -> Bool {
        shownAs == .downloads && countsDownloads && !entries.isEmpty
    }

    /// A tracker gives bonus points: the Bonus points measure has something to say.
    var hasBonusPoints: Bool { trackers.contains { $0.hasBonusPoints } }

    /// The measures worth a choice, Downloads first.
    var measures: [TrackersMeasure] {
        TrackersMeasure.allCases.filter { measure in
            switch measure {
            case .downloads: countsDownloads
            case .ratio: !trackers.isEmpty
            case .bonusPoints: hasBonusPoints
            }
        }
    }
}

/// The downloads of a period, a block each in its standing's color, oldest first: how many, and
/// what each did to the ratio, at a glance.
struct DownloadBlocks: View {
    let downloads: [TrackerDownload]

    var body: some View {
        // Wrapped onto as many lines as they take: a month can hold dozens.
        WrappingBlocks(colors: downloads.sorted { $0.addedAt < $1.addedAt }.map(\.standing.color))
            .accessibilityHidden(true)
    }
}

/// Blocks in rows: as many as fit a line, then the next one.
private struct WrappingBlocks: View {
    let colors: [Color]
    private let size = CGSize(width: 10, height: 12)
    private let gap: CGFloat = 2

    var body: some View {
        WrappingLayout(spacing: gap) {
            ForEach(colors.indices, id: \.self) { index in
                RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                    .fill(colors[index])
                    .frame(width: size.width, height: size.height)
            }
        }
    }
}

/// Lays its views out left to right, wrapping to a new line when the next one doesn't fit.
private struct WrappingLayout: Layout {
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let placed = places(subviews, in: width)
        return CGSize(width: placed.map(\.maxX).max() ?? 0, height: placed.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (frame, subview) in zip(places(subviews, in: bounds.width), subviews) {
            subview.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func places(_ subviews: Subviews, in width: CGFloat) -> [CGRect] {
        var origin = CGPoint.zero
        var lineHeight: CGFloat = 0
        return subviews.map { subview in
            let size = subview.sizeThatFits(.unspecified)
            if origin.x > 0, origin.x + size.width > width {
                origin = CGPoint(x: 0, y: origin.y + lineHeight + spacing)
                lineHeight = 0
            }
            let frame = CGRect(origin: origin, size: size)
            origin.x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
            return frame
        }
    }
}
