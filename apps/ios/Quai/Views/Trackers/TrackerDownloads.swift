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

    /// Under its name: "Dec 12 · 18.2 GB · ↑ 1.1 GB".
    func caption(locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        "\(date.day(locale: locale, timeZone: timeZone)) · \(Format.bytes(sizeBytes)) · ↑ \(Format.bytes(uploadedBytes))"
    }

    /// At its row's end: its own ratio, "Free" when it took nothing counted.
    func ratioText(locale: Locale = .current) -> String {
        ratio.map { Format.ratio($0, locale: locale) } ?? "Free"
    }

    /// What it did to the tracker's ratio: "−0.03"; nil when Quai can't say.
    func effectText(locale: Locale = .current) -> String? {
        ratioEffect.map { RatioEffect.text($0, locale: locale) }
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
    /// "1 or more", "Below 1", "Free": the legend's words and the list's.
    var label: String {
        switch self {
        case .oneOrMore: "1 or more"
        case .belowOne: "Below 1"
        case .free: "Free"
        }
    }

    var color: Color {
        switch self {
        case .oneOrMore: Palette.ok
        case .belowOne: Palette.toFix
        case .free: Palette.tertiaryText
        }
    }
}

extension Collection<Components.Schemas.TrackerDownload> {
    /// GLOSSARY: To upload: what the downloads below 1 still have to send, together.
    var toUploadBytes: Double { reduce(0) { $0 + $1.toUploadBytes } }

    /// Under a tracker's blocks: "179 GB to upload"; "All at 1 or more" once nothing is owed; nil
    /// when every one was free, or there is none.
    var toUploadLine: String? {
        let owed = toUploadBytes
        if owed > 0 { return "\(Format.bytes(owed)) to upload" }
        return contains { $0.standing == .oneOrMore } ? "All at 1 or more" : nil
    }

    /// The ones that lowered the ratio most, most first: at most `limit`.
    func loweredMost(_ limit: Int = 5) -> [Element] {
        Array(filter { ($0.ratioEffect ?? 0) < 0 }.sorted { ($0.ratioEffect ?? 0) < ($1.ratioEffect ?? 0) }.prefix(limit))
    }

    /// Those of one standing, in the list's order: below 1, the most owed first; 1 or more, the
    /// highest ratio first; free, the largest first.
    func of(_ standing: DownloadStanding) -> [Element] {
        let picked = filter { $0.standing == standing }
        switch standing {
        case .belowOne: return picked.sorted { $0.toUploadBytes > $1.toUploadBytes }
        case .oneOrMore: return picked.sorted { ($0.ratio ?? 0) > ($1.ratio ?? 0) }
        case .free: return picked.sorted { $0.sizeBytes > $1.sizeBytes }
        }
    }

    /// The downloads added the same day as this one, in the home's time zone, newest first.
    func sameDay(as download: Element, calendar: Calendar = .current) -> [Element] {
        filter { calendar.isDate($0.date, inSameDayAs: download.date) }.sorted { $0.addedAt > $1.addedAt }
    }
}

/// What the Trackers screen shows of each tracker, one at a time: its downloads, its ratio, its bonus points.
enum TrackersMeasure: String, CaseIterable, Identifiable {
    case downloads, ratio, bonusPoints
    var id: Self { self }

    var title: String {
        switch self {
        case .downloads: "Downloads"
        case .ratio: "Ratio"
        case .bonusPoints: "Bonus points"
        }
    }
}

/// What the Home's Trackers tile shows, chosen from its menu and kept on the iPhone: each tracker's
/// downloads this week, or its ratio.
enum TrackersShownAs: String, CaseIterable, Identifiable {
    case downloads, ratio
    static let tileStorageKey = "trackersTileShownAs"
    var id: Self { self }
    var label: String { self == .downloads ? "Downloads" : "Ratio" }
    var systemImage: String { self == .downloads ? "arrow.down.to.line" : "arrow.up.arrow.down" }
}

/// One line of the Trackers screen: a tracker followed, or a private indexer Quai reads no ratio of
/// whose downloads it counts (GLOSSARY: Tracker downloads). Opens its page.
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

    static func == (left: Self, right: Self) -> Bool { left.id == right.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

extension Components.Schemas.Trackers {
    /// The screen's lines: the trackers followed (the failing first, else in Prowlarr's order), then
    /// the private indexers that gave downloads over the period.
    var entries: [TrackerEntry] {
        ratios.map(TrackerEntry.tracker) + others.filter { !($0.downloads ?? []).isEmpty }.map(TrackerEntry.indexer)
    }

    /// The other indexers left under the lines: those without a download.
    var othersWithoutDownloads: [OtherIndexer] { others.filter { ($0.downloads ?? []).isEmpty } }

    /// The line of this id in this answer: a page shows the latest.
    func entry(_ id: String) -> TrackerEntry? { entries.first { $0.id == id } }

    /// The download client counted them: the Downloads measure has something to say.
    var countsDownloads: Bool { trackers.contains { $0.downloads != nil } || (otherIndexers ?? []).contains { $0.downloads != nil } }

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

/// The colors' legend over the downloads: "1 or more", "Below 1", "Free".
struct StandingLegend: View {
    var body: some View {
        HStack(spacing: 14) {
            ForEach([DownloadStanding.oneOrMore, .belowOne, .free], id: \.self) { standing in
                HStack(spacing: 5) {
                    RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                        .fill(standing.color)
                        .frame(width: 10, height: 10)
                    Text(standing == .oneOrMore ? "Ratio \(standing.label)" : standing.label)
                }
            }
        }
        .font(QuaiFont.caption)
        .foregroundStyle(Palette.secondaryText)
        .accessibilityElement(children: .combine)
    }
}
