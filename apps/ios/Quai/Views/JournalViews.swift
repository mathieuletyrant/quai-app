import SwiftUI

typealias JournalEntry = Components.Schemas.JournalEntry

extension JournalEntry {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

/// The journal's lines by day, newest first as they came: "Today", "Yesterday", then the date.
struct JournalDay: Identifiable {
    let title: String
    let entries: [JournalEntry]

    var id: String { title }

    static func days(_ entries: [JournalEntry], now: Date = .now, calendar: Calendar = .current) -> [JournalDay] {
        var days: [JournalDay] = []
        for entry in entries {
            let title = dayTitle(entry.date, now: now, calendar: calendar)
            if let last = days.last, last.title == title {
                days[days.count - 1] = JournalDay(title: title, entries: last.entries + [entry])
            } else {
                days.append(JournalDay(title: title, entries: [entry]))
            }
        }
        return days
    }

    /// "Today", "Yesterday", "Mon, Nov 24".
    static func dayTitle(_ date: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return "Yesterday"
        }
        return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }
}

/// What a journal entry looks like by its kind: an icon for what happened, grey, and a tone that
/// colors only what needs someone (a fix, orange) or went wrong (a warning or an error, red).
enum JournalLook {
    enum Tone: Equatable { case plain, fix, problem }

    /// The icon of a kind, by its exact kind first, then by its family (`fix.found` → `fix`).
    static func icon(kind: String) -> String {
        if let icon = byKind[kind] { return icon }
        let family = String(kind.split(separator: ".").first ?? "")
        return byFamily[family] ?? "circle"
    }

    static func tone(_ entry: JournalEntry) -> Tone {
        if entry.level != .info { return .problem }
        if entry.kind.hasPrefix("fix.") || entry.kind == "media.importBlocked" { return .fix }
        return .plain
    }

    private static let byKind: [String: String] = [
        "media.added": "plus",
        "media.grabbed": "arrow.down.to.line",
        "media.imported": "checkmark",
        "media.available": "play.fill",
        "media.importBlocked": "wrench.adjustable",
        "download.removed": "xmark",
        "request.pending": "person",
        "request.created": "person",
        "request.approved": "hand.thumbsup",
        "request.declined": "hand.thumbsdown",
        "alert.raised": "exclamationmark.triangle",
        "alert.over": "checkmark.circle",
        "quiet.on": "moon",
        "quiet.off": "moon",
        "reclaimerr.moved": "folder",
        "service.available": "checkmark.circle",
        "service.reached": "checkmark.circle",
        "cloud.reachable": "checkmark.circle",
    ]

    private static let byFamily: [String: String] = [
        "fix": "wrench.adjustable",
        "playback": "play.tv",
        "releases": "calendar",
        "activity": "dot.radiowaves.left.and.right",
        "push": "iphone",
        "action": "hand.tap",
        "alert": "bell",
        "service": "exclamationmark.triangle",
        "home": "house",
        "cloud": "cloud",
        "webhook": "link",
        "tracker": "arrow.up.arrow.down",
        "cleanuparr": "trash",
        "reclaimerr": "trash",
        "request": "person",
    ]
}

/// One line of the journal: what happened, over who it's about and when. One with metadata
/// unfolds on a tap to show it, label and value: the line stays two rows however much it carries.
struct JournalRow: View {
    let entry: JournalEntry
    @State private var unfolded: Bool

    /// `unfolded`: its metadata shown from the start (the screenshots).
    init(entry: JournalEntry, unfolded: Bool = false) {
        self.entry = entry
        _unfolded = State(initialValue: unfolded)
    }

    var body: some View {
        if entry.metadata?.isEmpty == false {
            Button {
                withAnimation(.snappy) { unfolded.toggle() }
            } label: {
                rowContent
            }
            .buttonStyle(.plain)
            .accessibilityHint(unfolded ? "Hides the details" : "Shows the details")
        } else {
            rowContent
        }
    }

    private var rowContent: some View {
        HStack(alignment: .top, spacing: 12) {
            JournalIcon(entry: entry)
            lines
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var lines: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(entry.text)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if entry.metadata?.isEmpty == false {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                        .rotationEffect(.degrees(unfolded ? 180 : 0))
                        .accessibilityHidden(true)
                }
            }
            ServiceLine(
                services: [entry.source.rawValue],
                detail: Text(entry.date, format: .relative(presentation: .named, unitsStyle: .narrow))
            )
            if unfolded {
                JournalMetadata(metadata: entry.metadata ?? [])
                    .padding(.top, 6)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// What happened, at a glance: the kind's icon on a rounded square, grey unless it needs someone.
struct JournalIcon: View {
    let entry: JournalEntry

    private var colors: (symbol: Color, fill: Color) {
        switch JournalLook.tone(entry) {
        case .plain: (Palette.secondaryText, Palette.raised)
        case .fix: (Palette.toFix, Palette.toFix.opacity(0.16))
        case .problem: (Palette.alert, Palette.alert.opacity(0.16))
        }
    }

    var body: some View {
        Image(systemName: JournalLook.icon(kind: entry.kind))
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(colors.symbol)
            .frame(width: 32, height: 32)
            .background(colors.fill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// An entry's metadata, one row each: its label, then the value as the service said it, whole.
struct JournalMetadata: View {
    let metadata: [Components.Schemas.JournalMetadatum]

    /// The labels' column: "Indexer", "Release", "Quality" fit, the values line up after it. A longer label
    /// widens its own row rather than wrapping in the column.
    private static let labelWidth: CGFloat = 60

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(metadata.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(item.label)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.tertiaryText)
                        .fixedSize()
                        .frame(minWidth: Self.labelWidth, alignment: .leading)
                    Text(item.value)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
        }
        .detailsBox()
    }
}

extension View {
    /// The box a row's details unfold in: an activity's metadata, a title's torrents in Free up space.
    func detailsBox() -> some View {
        padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// The fullest media disk, as the Storage tile reads it.
struct DiskReading: Equatable {
    let freeBytes: Double
    let totalBytes: Double

    init(_ disk: Components.Schemas.DiskSpace) {
        freeBytes = disk.freeBytes
        totalBytes = disk.totalBytes
    }

    var usedShare: Double { totalBytes > 0 ? 1 - freeBytes / totalBytes : 0 }

    /// "793 GB"
    var free: String { Format.bytes(freeBytes) }

    /// "free of 1.96 TB"
    var ofTotal: String { "free of \(Format.bytes(totalBytes))" }
}

/// The fullest media disk: large, on one line, the free space and a bar that fills up; small, the
/// free space in large over its bar. Opens Storage.
struct StorageTile: View {
    let reading: DiskReading
    /// The Low disk space alert is going on.
    var isLow = false
    var small = false
    /// Large, its own tile; unframed, the top of one that holds Free up space's line under it.
    var framed = true

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var smallBody: some View {
        SquareTile {
            TileLabel(title: "Storage", systemImage: "internaldrive.fill", color: color)
            Spacer(minLength: 8)
            Text(reading.free)
                .font(.system(size: 26, weight: .bold))
                .monospacedDigit()
                .tracking(-0.3)
                .foregroundStyle(isLow ? Palette.toFix : Palette.primaryText)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Text(reading.ofTotal)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
                .lineLimit(1)
            ProgressBar(value: reading.usedShare, color: color)
                .padding(.top, 10)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Storage: the disks over time")
    }

    @ViewBuilder private var largeBody: some View {
        if framed {
            Tile { largeContent }
                .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens Storage: the disks over time")
        } else {
            VStack(alignment: .leading, spacing: 10) { largeContent }
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .padding(.bottom, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens Storage: the disks over time")
        }
    }

    @ViewBuilder private var largeContent: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "internaldrive.fill")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(color)
            Text(reading.free)
                .font(.system(size: 15, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(isLow ? Palette.toFix : Palette.primaryText)
            Text(reading.ofTotal)
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.secondaryText)
            Spacer(minLength: 8)
            Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Palette.tertiaryText)
        }
        ProgressBar(value: reading.usedShare, color: color)
            .accessibilityHidden(true)
    }
}
