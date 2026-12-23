import SwiftUI

typealias JournalEntry = Components.Schemas.JournalEntry

extension JournalEntry {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }

    /// Its text for a narrow row: a break never leaves the "·" of "Stick · S02E09" at the start of a line.
    var line: String { text.replacing(" · ", with: "\u{00A0}·\u{00A0}") }
}

/// How a journal entry reads in a list: what it is about, then what happened, on a line each: "Stick · S02E09"
/// over "Imported", "Sonarr reports a problem" over its reason.
struct JournalSummary: Equatable {
    let headline: String
    /// What happened to the title, or an alert's reason; nil when the headline says it all.
    let detail: String?
    /// Whether the headline is a title, cut in its middle to keep its episode in view.
    let isTitle: Bool
    /// The entry's sentence, when it says more than the two lines.
    let sentence: String?

    init(_ entry: JournalEntry) {
        if let title = entry.title, let action = Self.actions[entry.kind] {
            headline = title
            detail = action
            isTitle = true
            sentence = Self.saidWhole.contains(entry.kind) ? nil : entry.line
            return
        }
        isTitle = false
        sentence = nil
        // An alert's reason: "Sonarr reports a problem: Unable to communicate…", "Sonarr: fixed — Unable to communicate…".
        for separator in [" — ", ": "] where entry.kind.hasPrefix("alert.") {
            guard let cut = entry.text.range(of: separator), cut.upperBound < entry.text.endIndex else { continue }
            headline = String(entry.text[..<cut.lowerBound])
            detail = String(entry.text[cut.upperBound...])
            return
        }
        headline = entry.line
        detail = nil
    }

    /// The kinds whose sentence says no more than the title and the action.
    private static let saidWhole: Set = ["media.added", "media.grabbed", "media.imported", "media.available", "request.approved"]

    private static let actions: [String: String] = [
        "media.added": "Added",
        "media.grabbed": "Grabbed",
        "media.imported": "Imported",
        "media.available": "Available",
        "media.importBlocked": "Import blocked",
        "library.edit": "Edited",
        "library.edit.failed": "Edit failed",
        "library.delete": "Deleted",
        "library.delete.failed": "Delete failed",
        "download.removed": "Download gone before its import",
        "playback.started": "Started playing",
        "playback.stopped": "Stopped playing",
        "fix.found": "To fix",
        "reclaimerr.deleted": "Deleted",
        "reclaimerr.moved": "Moved",
        "cleanuparr.removed": "Removed from the queue",
        "cleanuparr.cleaned": "Seed cleanup",
        "request.created": "Requested",
        "request.pending": "Waiting for approval",
        "request.approved": "Request approved",
        // Declined, or removed in Seerr: its sentence says which.
        "request.declined": "Request closed",
    ]
}

/// The journal's lines by day, newest first as they came: "Today", "Yesterday", then the date.
struct JournalDay: Identifiable {
    let title: String
    private(set) var entries: [JournalEntry]

    var id: String { title }

    static func days(_ entries: [JournalEntry], now: Date = .now, calendar: Calendar = .current) -> [JournalDay] {
        var days: [JournalDay] = []
        for entry in entries {
            let title = dayTitle(entry.date, now: now, calendar: calendar)
            if days.last?.title == title {
                // In place: copying the day's entries for each one would cost the square of a busy day.
                days[days.count - 1].entries.append(entry)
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
        "library.edit": "pencil",
        "library.edit.failed": "pencil",
        "library.delete": "trash",
        "library.delete.failed": "trash",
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
        "maintainerr": "trash",
        "request": "person",
    ]
}

/// One entry of the journal: what it is about, what happened, then the service and when. One that says
/// more (its sentence, its metadata, a reason longer than its line) unfolds on a tap.
struct JournalRow: View {
    let entry: JournalEntry
    @State private var unfolded: Bool
    /// The detail's width on one line, and the room it has: wider, it is cut.
    @State private var detailWidth: CGFloat = 0
    @State private var detailRoom: CGFloat = 0

    private var summary: JournalSummary { JournalSummary(entry) }
    private var hasDetails: Bool { summary.sentence != nil || entry.metadata?.isEmpty == false }
    private var unfolds: Bool { hasDetails || detailWidth > detailRoom + 0.5 }

    /// `unfolded`: its details shown from the start (the screenshots).
    init(entry: JournalEntry, unfolded: Bool = false) {
        self.entry = entry
        _unfolded = State(initialValue: unfolded)
    }

    var body: some View {
        if unfolds {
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
                Text(summary.headline)
                    .font(QuaiFont.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.primaryText)
                    .modifier(HeadlineLines(isTitle: summary.isTitle))
                    .frame(maxWidth: .infinity, alignment: .leading)
                if unfolds {
                    Image(systemName: "chevron.down")
                        .font(.system(.caption2, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                        .rotationEffect(.degrees(unfolded ? 180 : 0))
                        .accessibilityHidden(true)
                }
            }
            if let detail = summary.detail { detailLine(detail) }
            ServiceLine(
                services: [entry.source.rawValue],
                detail: Text(entry.date, format: .relative(presentation: .named, unitsStyle: .narrow))
            )
            if unfolded, hasDetails {
                JournalDetails(sentence: summary.sentence, metadata: entry.metadata ?? [])
                    .padding(.top, 6)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// One line, whole once unfolded.
    private func detailLine(_ detail: String) -> some View {
        Text(detail)
            .lineLimit(unfolded ? nil : 1)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { detailRoom = $0 }
            .background {
                Text(detail)
                    .lineLimit(1)
                    .fixedSize()
                    .hidden()
                    .accessibilityHidden(true)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { detailWidth = $0 }
            }
            .font(QuaiFont.subheadline)
            .foregroundStyle(Palette.primaryText)
    }
}

/// A title keeps to one line, its episode in view; a sentence is never cut short.
private struct HeadlineLines: ViewModifier {
    let isTitle: Bool

    func body(content: Content) -> some View {
        if isTitle {
            content.oneLineUnlessLarge().truncationMode(.middle)
        } else {
            content.fixedSize(horizontal: false, vertical: true)
        }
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

/// What an entry's lines leave out: its sentence, then its metadata, one row each: its label, then the
/// value as the service said it, whole.
struct JournalDetails: View {
    let sentence: String?
    let metadata: [Components.Schemas.JournalMetadatum]

    /// The labels' column: "Indexer", "Release", "Quality" fit, the values line up after it. A longer label
    /// widens its own row rather than wrapping in the column.
    private static let labelWidth: CGFloat = 60

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let sentence {
                Text(sentence)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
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
