import SwiftUI

typealias IndexerState = Components.Schemas.IndexerState
typealias OtherIndexer = Components.Schemas.OtherIndexer

extension Components.Schemas.OtherIndexer: Identifiable {}

extension Components.Schemas.IndexerState {
    /// Prowlarr leaves it out after failures.
    var isFailing: Bool { state == .failing }
    var isDisabled: Bool { state == .disabled }

    /// "Works", "Failing", "Disabled".
    var word: String {
        switch state {
        case .works: "Works"
        case .failing: "Failing"
        case .disabled: "Disabled"
        }
    }

    var color: Color {
        switch state {
        case .works: Palette.ok
        case .failing: Palette.alert
        case .disabled: Palette.secondaryText
        }
    }

    /// "Left out until 6:40 PM"; without Prowlarr's date, why alone.
    func leftOutLine(now: Date = .now, locale: Locale = .current, calendar: Calendar = .current) -> String {
        guard let leftOutUntil else { return "Left out after failures" }
        return "Left out until \(Date(timeIntervalSince1970: leftOutUntil / 1000).moment(now: now, locale: locale, calendar: calendar))"
    }

    /// "Failing since 2:10 PM"; nil when Prowlarr doesn't say.
    func failingLine(now: Date = .now, locale: Locale = .current, calendar: Calendar = .current) -> String? {
        failingSince.map { "Failing since \(Date(timeIntervalSince1970: $0 / 1000).moment(now: now, locale: locale, calendar: calendar))" }
    }
}

extension Components.Schemas.OtherIndexer {
    /// "Public", "Private"; nil when Prowlarr doesn't say.
    var kindName: String? {
        switch kind {
        case ._public: "Public"
        case .semiPrivate: "Semi-private"
        case ._private: "Private"
        case .usenet: "Usenet"
        case nil: nil
        }
    }

    /// Under its name: "Public", "Private · Quai can't read its ratio yet", "Public · disabled in Prowlarr".
    var subtitle: String? {
        let detail: String? = if indexer?.isDisabled == true {
            "disabled in Prowlarr"
        } else {
            switch ratio {
            case .noKey: "its key isn't set"
            case .notSupported: "Quai can't read its ratio yet"
            case nil: nil
            }
        }
        let line = [kindName, detail].compactMap(\.self).joined(separator: " · ")
        return line.isEmpty ? nil : line.prefix(1).uppercased() + line.dropFirst()
    }
}

/// An indexer of Prowlarr on the Trackers screen and its tile: a tracker whose ratio shows, or
/// one of the other indexers (GLOSSARY).
enum TrackersRow: Identifiable {
    case ratio(TrackerRatio)
    case other(OtherIndexer)

    var id: String {
        switch self {
        case let .ratio(tracker): "tracker-\(tracker.id)"
        case let .other(indexer): "indexer-\(indexer.id)"
        }
    }

    var name: String {
        switch self {
        case let .ratio(tracker): tracker.name
        case let .other(indexer): indexer.name
        }
    }

    var state: IndexerState? {
        switch self {
        case let .ratio(tracker): tracker.indexerState
        case let .other(indexer): indexer.indexer
        }
    }
}

extension Components.Schemas.Trackers {
    /// The trackers whose ratio shows, the failing ones first, else in Prowlarr's order.
    var ratios: [TrackerRatio] { trackers.failingFirst(\.indexerState) }
    /// The indexers without a ratio, the failing ones first, else in Prowlarr's order.
    var others: [OtherIndexer] { (otherIndexers ?? []).failingFirst(\.indexer) }

    /// The tile's rows: the failing ones first, then the ratios, then the other indexers.
    var rows: [TrackersRow] {
        (trackers.map(TrackersRow.ratio) + (otherIndexers ?? []).map(TrackersRow.other)).failingFirst(\.state)
    }

    /// "All 5 work", "3 of 4 work", the disabled ones not counted; nil while no state is known.
    var headline: String? {
        let used = rows.compactMap(\.state).filter { !$0.isDisabled }
        let working = used.count { !$0.isFailing }
        if used.isEmpty { return nil }
        if working == used.count { return used.count == 1 ? "It works" : "All \(used.count) work" }
        return "\(working) of \(used.count) work"
    }

    /// Under the screen's title: "4 of 5 work · ratios read at 10:00 AM", each part when it is known.
    func subtitle(now: Date = .now, calendar: Calendar = .current) -> String {
        let read = trackers.lastRead?.readingTime(now: now, calendar: calendar)
        switch (headline, read) {
        case let (headline?, read?): return "\(headline) · ratios read \(read)"
        case let (headline?, nil): return headline
        case let (nil, read?): return "A reading every hour, last \(read)"
        case (nil, nil): return trackers.isEmpty ? "Prowlarr's indexers" : "A reading every hour"
        }
    }

    /// Under the other indexers: whose state it is, or how to get a ratio when the home follows no tracker.
    var othersNote: String {
        if !trackers.isEmpty { return "Without a ratio: their state is Prowlarr's." }
        let advice = "For a private tracker's ratio, set its key in Quai Home's console, Trackers."
        return others.contains { $0.kind == ._public } ? "A public indexer has no account, so no ratio. \(advice)" : advice
    }
}

private extension Array {
    /// The failing ones first; each part keeps its order.
    func failingFirst(_ state: (Element) -> IndexerState?) -> [Element] {
        filter { state($0)?.isFailing == true } + filter { state($0)?.isFailing != true }
    }
}

private extension Date {
    /// "6:40 PM" today, "Dec 19, 6:40 AM" another day.
    func moment(now: Date, locale: Locale, calendar: Calendar) -> String {
        let time = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone).hour().minute()
        return formatted(calendar.isDate(self, inSameDayAs: now) ? time : time.month(.abbreviated).day())
    }
}

/// An indexer's state, in its color: said by VoiceOver only when the state isn't written beside it.
struct IndexerDot: View {
    let state: IndexerState
    var spoken = false

    var body: some View {
        Circle()
            .fill(state.color)
            .frame(width: 8, height: 8)
            .accessibilityLabel(state.word)
            .accessibilityHidden(!spoken || state.state == .works)
    }
}

/// An indexer's state in a word, at the end of its line.
struct IndexerStateWord: View {
    let state: IndexerState

    var body: some View {
        Text(state.word)
            .font(QuaiFont.caption.weight(.semibold))
            .foregroundStyle(state.color)
            .fixedSize()
    }
}

/// The button an indexer's state calls for: Test again on a failing one, Enable on a disabled one.
/// It waits for Prowlarr's answer, and says why when it didn't work.
struct IndexerButton: View {
    let state: IndexerState
    let name: String
    let act: () async throws -> Void
    @State private var acting = false
    @State private var failure: String?

    var body: some View {
        Button {
            acting = true
            Task {
                do { try await Felt.result(await act()) } catch { failure = error.message(replacing: failure) }
                acting = false
            }
        } label: {
            HStack(spacing: 6) {
                if acting { ProgressView().controlSize(.small) }
                Text(state.isFailing ? "Test again" : "Enable")
            }
        }
        .buttonStyle(FixButtonStyle(prominent: false))
        .fixedSize()
        .disabled(acting)
        .accessibilityLabel("\(state.isFailing ? "Test again" : "Enable") \(name)")
        .alert(
            state.isFailing ? "\(name) is still failing" : "Couldn't enable \(name)",
            isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
    }
}

/// Prowlarr's indexers without a ratio (GLOSSARY: Other indexers), each with its state.
struct OtherIndexersSection: View {
    let trackers: Components.Schemas.Trackers
    let period: StoragePeriod

    var body: some View {
        // Alone on the screen, they need no title.
        GroupedSection(header: trackers.trackers.isEmpty ? nil : "Other indexers", footer: trackers.othersNote) {
            ForEach(trackers.others) { OtherIndexerRow(indexer: $0, period: period) }
        }
        .accessibilityIdentifier("other-indexers")
    }
}

private struct OtherIndexerRow: View {
    let indexer: OtherIndexer
    let period: StoragePeriod
    @Environment(Connection.self) private var connection

    private var state: IndexerState? { indexer.indexer }

    var body: some View {
        HStack(spacing: 12) {
            if let state { IndexerDot(state: state) }
            VStack(alignment: .leading, spacing: 2) {
                Text(indexer.name)
                    .font(QuaiFont.body)
                    .foregroundStyle(state?.isDisabled == true ? Palette.secondaryText : Palette.primaryText)
                if let state, state.isFailing {
                    if let failing = state.failingLine() {
                        Text(failing).foregroundStyle(Palette.secondaryText)
                    }
                    Text(state.leftOutLine()).foregroundStyle(Palette.alert)
                } else if let subtitle = indexer.subtitle {
                    Text(subtitle).foregroundStyle(Palette.secondaryText)
                }
            }
            .font(QuaiFont.caption)
            .accessibilityElement(children: .combine)
            Spacer(minLength: 8)
            if let state {
                if state.state == .works {
                    IndexerStateWord(state: state)
                } else {
                    IndexerButton(state: state, name: indexer.name) {
                        if state.isFailing {
                            try await connection.testIndexerAgain(indexer.id, period: period)
                        } else {
                            try await connection.enable(indexer, period: period)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .rowHeight(60)
    }
}

/// Opens Prowlarr's site, at its address at home when it answers there, else from outside; nothing
/// when the home gave none.
struct ProwlarrButton: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @State private var opening = false

    private var prowlarr: ServiceState? {
        connection.services?.items.first { $0.service == .prowlarr && $0.hasSite }
    }

    var body: some View {
        if let prowlarr {
            Button {
                opening = true
                Task {
                    if let site = await connection.siteToOpen(prowlarr.webUrls) { openURL(site) }
                    opening = false
                }
            } label: {
                HStack(spacing: 6) {
                    Text(prowlarr.name)
                    SiteArrow(item: prowlarr, opening: opening)
                }
            }
            .buttonStyle(FixButtonStyle(prominent: false))
            .fixedSize()
            .disabled(opening)
            .accessibilityHint("Opens Prowlarr's site")
            .accessibilityIdentifier("open-prowlarr")
        }
    }
}
