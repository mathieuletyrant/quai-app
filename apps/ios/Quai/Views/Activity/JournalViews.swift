import SwiftUI

typealias JournalEntry = Components.Schemas.JournalEntry

extension JournalEntry {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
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
        if calendar.isDate(date, inSameDayAs: now) { return String(localized: "Today") }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return String(localized: "Yesterday")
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
        "tracker.freeleech": "gift",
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

extension JournalEntry {
    /// What unfolds under its lines: its metadata, then the iPhone that did it, unless they name it already.
    var details: [Components.Schemas.JournalMetadatum] {
        guard let deviceName, !(headline ?? text).contains(deviceName) else { return metadata ?? [] }
        return (metadata ?? []) + [.init(label: "iPhone", value: deviceName)]
    }
}

/// One entry of the journal: its headline, whole, its subline, then the service and when. One that holds
/// more (a subline longer than its room, its metadata) unfolds on a tap.
struct JournalRow: View {
    let entry: JournalEntry
    @State private var unfolded: Bool
    @State private var sublineCut = false

    private var hasMetadata: Bool { !entry.details.isEmpty }
    private var unfolds: Bool { hasMetadata || sublineCut }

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
                headline
                    .foregroundStyle(Palette.primaryText)
                if unfolds {
                    Image(systemName: "chevron.down")
                        .font(.system(.caption2, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                        .rotationEffect(.degrees(unfolded ? 180 : 0))
                        .accessibilityHidden(true)
                }
            }
            if let subline = entry.subline {
                FoldedLine(text: subline, unfolded: unfolded, isCut: $sublineCut)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
            }
            ServiceLine(
                services: [entry.source.rawValue],
                // Not `.narrow`: French writes it "-16 min", which reads as a negative time.
                detail: Text(entry.date, format: .relative(presentation: .named, unitsStyle: .abbreviated))
            )
            if unfolded, hasMetadata {
                JournalMetadata(metadata: entry.details)
                    .padding(.top, 6)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var headline: some View {
        if let headline = entry.headline {
            // Whole on as many lines as it takes: the same text folded and unfolded.
            Text(headline)
                .font(QuaiFont.subheadline.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            // A Quai Home that doesn't write its lines yet: its sentence, whole.
            Text(entry.text)
                .font(QuaiFont.subheadline)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// A text on one line, whole once unfolded; `isCut` says whether one line is too short for it.
private struct FoldedLine: View {
    let text: String
    let unfolded: Bool
    @Binding var isCut: Bool
    @State private var width: CGFloat = 0
    @State private var room: CGFloat = 0

    var body: some View {
        Text(text)
            .lineLimit(unfolded ? nil : 1)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
            .background {
                // As wide as it would be on one line.
                Text(text)
                    .lineLimit(1)
                    .fixedSize()
                    .hidden()
                    .accessibilityHidden(true)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            }
            .onChange(of: room > 0 && width > room + 0.5, initial: true) { _, cut in isCut = cut }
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
