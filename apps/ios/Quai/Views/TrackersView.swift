import Charts
import SwiftUI

typealias TrackerRatio = Components.Schemas.TrackerRatio

extension Components.Schemas.TrackerRatio: Identifiable {
    var id: String { tracker }
}

extension Components.Schemas.RatioReading {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

/// A ratio's change over the period: the card says it whole, the tile its amount.
struct RatioChange: Equatable {
    /// "+0.18", "−0.05"; empty when too small to show in hundredths.
    let amount: String
    /// "this month".
    let span: String
    /// Up: said in the accent; down or flat: in secondary text.
    let isUp: Bool

    /// "+0.18 this month", "−0.05 this week", "No change this year".
    var text: String { amount.isEmpty ? "No change \(span)" : "\(amount) \(span)" }
}

extension Components.Schemas.TrackerRatio {
    /// Freeleech at its last reading, a reading that still stands (GLOSSARY: Freeleech).
    var isFreeleech: Bool { freeleech == true && notRead == nil }

    /// The tile's figure: "2.41"; "Not read" when the last read failed and none came before; "Not yet" before the first.
    var tileRatio: String {
        if let ratio { return Format.ratio(ratio) }
        return notRead == nil ? "Not yet" : "Not read"
    }

    /// The last reading's ratio less the period's first; nil under two readings.
    func change(over period: StoragePeriod, locale: Locale = .current) -> RatioChange? {
        guard readings.count > 1, let first = readings.first, let last = readings.last else { return nil }
        // In hundredths, as the ratio shows: a change too small to show is no change.
        let hundredths = ((last.ratio - first.ratio) * 100).rounded()
        if hundredths == 0 { return RatioChange(amount: "", span: period.span, isUp: false) }
        let sign = hundredths > 0 ? "+" : "−"
        let amount = "\(sign)\(Format.ratio(abs(hundredths) / 100, locale: locale))"
        return RatioChange(amount: amount, span: period.span, isUp: hundredths > 0)
    }

    /// Its indexer is disabled in Prowlarr (GLOSSARY: Tracker): Radarr and Sonarr don't download from it.
    var isDisabled: Bool { disabled == true }

    /// Its indexer's state (GLOSSARY); from a Quai Home that doesn't say it, disabled at most.
    var indexerState: IndexerState? { indexer ?? (isDisabled ? IndexerState(state: .disabled) : nil) }

    /// Under the tile's ratio: "Failing", "Not read" (in the to-fix color), "Disabled", or the change over the tile's period; nothing without one.
    func tileNote(locale: Locale = .current) -> (text: String, color: Color)? {
        if let state = indexerState, state.isFailing { return (state.word, TileInk.alert) }
        if notRead != nil { return ("Not read", Palette.toFix) }
        if isDisabled { return ("Disabled", TileInk.muted) }
        guard let change = change(over: TrackersTile.period, locale: locale), !change.amount.isEmpty else { return nil }
        return (change.amount, change.isUp ? Palette.ok : TileInk.muted)
    }

    /// The tracker refused its key, the one failure a new key settles. Told by Quai Home's own words, as every version says them.
    var isKeyRefused: Bool { notRead?.reason.hasPrefix("Key refused") == true }

    /// At the card's foot while its ratio isn't read: "Key refused", the HTTP status left out.
    var notReadLine: String? {
        isKeyRefused ? "Key refused" : notRead?.reason
    }

    /// Under it: "Last read 3 days ago"; nil when it never was.
    var lastReadLine: String? {
        readAt.map { "Last read \(Date(timeIntervalSince1970: $0 / 1000).formatted(.relative(presentation: .named)))" }
    }

    /// At a disabled tracker's foot: "Disabled by Quai", with since when under it; by hand, "Disabled in Prowlarr".
    var disabledLine: String { disabledAt == nil ? "Disabled in Prowlarr" : "Disabled by Quai" }

    /// "Since Dec 1"; nil when it was disabled by hand.
    func disabledSinceLine(locale: Locale = .current, timeZone: TimeZone = .current) -> String? {
        disabledAt.map { "Since \(Date(timeIntervalSince1970: $0 / 1000).day(locale: locale, timeZone: timeZone))" }
    }

    /// "↑ 4.82 TB uploaded  ↓ 2 TB downloaded", what the tracker gives of them; nil when neither.
    var transfer: String? {
        let parts = [
            uploadedBytes.map { "↑ \(Format.bytes($0)) uploaded" },
            downloadedBytes.map { "↓ \(Format.bytes($0)) downloaded" },
        ].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: "  ")
    }

    /// Its ratio over the period, as its chart draws it.
    var points: [ChartPoint] { readings.map { ChartPoint(date: $0.date, value: $0.ratio) } }

    /// The tracker gives its bonus points (GLOSSARY): its card has the Ratio and Bonus points tabs.
    var hasBonusPoints: Bool { bonusPoints != nil }

    /// Its bonus points over the period, as their chart draws them: the readings that have them.
    var bonusPointsCurve: [ChartPoint] {
        readings.compactMap { reading in reading.bonusPoints.map { ChartPoint(date: reading.date, value: $0) } }
    }

    /// Each pair of its readings that have bonus points, one after the other: a rise is earned, a drop spent.
    private var bonusPointsSteps: [(before: ChartPoint, after: ChartPoint)] {
        let curve = bonusPointsCurve
        return zip(curve, curve.dropFirst()).map { (before: $0, after: $1) }
    }

    /// What it earned over the period: the sum of its rises. Beyond 30 days a reading is its day's
    /// last, so what a day spent comes off what it earned that day.
    var bonusPointsEarned: Double {
        bonusPointsSteps.reduce(0) { $0 + max(0, $1.after.value - $1.before.value) }
    }

    /// Its drops of a point or more: spends. Under a point is the tracker's rounding, not a spend.
    private var bonusPointsSpendSteps: [(before: ChartPoint, after: ChartPoint)] {
        bonusPointsSteps.filter { $0.before.value - $0.after.value >= 1 }
    }

    /// What was spent over the period (upload credit, freeleech): the sum of its spends, those its chart marks.
    var bonusPointsSpent: Double {
        bonusPointsSpendSteps.reduce(0) { $0 + $1.before.value - $1.after.value }
    }

    /// Where its bonus points were spent: a hollow round on their chart.
    var bonusPointsSpends: [ChartPoint] { bonusPointsSpendSteps.map(\.after) }

    /// Under the Bonus points tab's figure: "+16,800 this month", "Nothing earned this week"; nil under
    /// two readings that have them.
    func bonusPointsChange(over period: StoragePeriod, locale: Locale = .current) -> String? {
        guard bonusPointsCurve.count > 1 else { return nil }
        let earned = bonusPointsEarned.rounded()
        return earned > 0 ? "+\(Format.count(earned, locale: locale)) \(period.span)" : "Nothing earned \(period.span)"
    }

    /// "−5,000 spent this month · 58 an hour · seeding 64": what the tracker gives of them, under its
    /// bonus points' chart (or seeding alone under its ratio's, when it gives no bonus points); nil when none.
    func seedNote(over period: StoragePeriod, locale: Locale = .current) -> String? {
        let spent = bonusPointsSpent.rounded()
        let parts = [
            spent > 0 ? "−\(Format.count(spent, locale: locale)) spent \(period.span)" : nil,
            bonusPointsPerHour.map { "\(Format.count($0, locale: locale)) an hour" },
            seeding.map { "seeding \(Format.count($0, locale: locale))" },
        ].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

extension Collection<Components.Schemas.TrackerRatio> {
    /// When the latest reading of any tracker was.
    var lastRead: Date? {
        compactMap(\.readAt).max().map { Date(timeIntervalSince1970: $0 / 1000) }
    }
}

extension URL {
    /// The console's address on one of its pages: "http://umbrel.local:3078/#trackers".
    func consolePage(_ page: String) -> URL {
        guard var parts = URLComponents(url: self, resolvingAgainstBaseURL: true) else { return self }
        parts.fragment = page
        return parts.url ?? self
    }
}

extension Date {
    /// When the last reading was: "at 10:00" today, "on Nov 30" another day.
    func readingTime(now: Date = .now, calendar: Calendar = .current) -> String {
        calendar.isDate(self, inSameDayAs: now)
            ? "at \(formatted(date: .omitted, time: .shortened))"
            : "on \(formatted(.dateTime.month(.abbreviated).day()))"
    }

    /// "Nov 28": the day alone.
    func day(locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        formatted(Date.FormatStyle(locale: locale, timeZone: timeZone).month(.abbreviated).day())
    }
}

/// Trackers: each tracker's ratio over time, with its upload and download (GLOSSARY: Ratio
/// readings), a card per tracker followed; then Prowlarr's other indexers. Each with its indexer's
/// state, the failing ones first, else in Prowlarr's order.
struct TrackersView: View {
    @Environment(Connection.self) private var connection
    @State private var period: StoragePeriod = .month

    private var trackers: [TrackerRatio] { connection.trackers?.ratios ?? [] }
    private var hasOthers: Bool { connection.trackers?.others.isEmpty == false }
    /// The period of the ratios shown: the last answer's, until the next one replaces it.
    private var shownPeriod: StoragePeriod {
        connection.trackers.flatMap { StoragePeriod(rawValue: $0.period.rawValue) } ?? period
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "Trackers", subtitle: connection.trackers?.subtitle()) { ProwlarrButton() }
        } content: {
            if !trackers.isEmpty {
                Picker("Period", selection: $period) {
                    ForEach(StoragePeriod.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
            }
            if let error = connection.trackersError {
                MessageTile(title: "Can't read the trackers", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            if connection.awaits(connection.trackers, failure: connection.trackersError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if connection.trackers != nil, trackers.isEmpty, !hasOthers {
                MessageTile(
                    title: "No tracker followed",
                    message: "Set a tracker's key in Quai Home's console, Trackers.",
                    systemImage: "arrow.up.arrow.down",
                    color: Palette.accent
                )
            }
            ForEach(trackers) { tracker in
                TrackerCard(tracker: tracker, period: shownPeriod)
            }
            if let shown = connection.trackers, hasOthers {
                OtherIndexersSection(trackers: shown, period: shownPeriod)
            }
        }
        .task(id: period) { await connection.loadTrackers(period) }
        // Prowlarr's site, when the Home hasn't read the services yet.
        .task { if connection.services == nil { await connection.loadServices() } }
        .refreshable { await connection.loadTrackers(period) }
    }
}

/// Which curve a tracker's card draws: its ratio, or its bonus points (GLOSSARY) when the tracker gives them.
enum TrackerCurve {
    case ratio
    case bonusPoints
}

/// One tracker: its ratio now and its change over the period (beside its bonus points, each in a tab
/// that picks the chart, when the tracker gives them), why it wasn't read, its chart (the ratio's with
/// its Low ratio threshold, or the bonus points' with their spends), its upload and download, what it
/// spent, earns an hour and seeds; at its foot, what its indexer's state calls for (Test again, Enable).
struct TrackerCard: View {
    let tracker: TrackerRatio
    let period: StoragePeriod
    @Environment(Connection.self) private var connection
    @State private var curve = TrackerCurve.ratio

    /// The bonus points' chart, while its tab is picked and the tracker gives them.
    private var showsBonusPoints: Bool { curve == .bonusPoints && tracker.hasBonusPoints }

    private var state: IndexerState? { tracker.indexerState }
    private var tint: Color { tracker.notRead == nil ? Palette.trackers : Palette.toFix }
    /// The ratio's curve and its tab's ring: grey while it is disabled, as the bonus points' are.
    private var curveTint: Color { tracker.isDisabled ? Palette.secondaryText : Palette.accent }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                if let state {
                    IndexerDot(state: state)
                } else {
                    Image(systemName: "arrow.up.arrow.down")
                        .font(.system(.footnote, weight: .bold))
                        .foregroundStyle(tint)
                }
                Text(tracker.name.uppercased())
                    .font(QuaiFont.eyebrow)
                    .foregroundStyle(Palette.secondaryText)
                if tracker.notRead != nil {
                    Badge(text: "NOT READ", fill: Palette.toFix.opacity(0.16), color: Palette.toFix)
                } else if tracker.freeleech == true {
                    Badge(text: "FREELEECH", fill: Palette.ok.opacity(0.16), color: Palette.ok)
                }
                Spacer(minLength: 8)
                if let state { IndexerStateWord(state: state) }
            }
            figures
            chart
            if !showsBonusPoints, let transfer = tracker.transfer {
                Text(transfer)
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
            }
            // With bonus points, under their chart; without, the seeds alone, under the ratio's.
            if showsBonusPoints || !tracker.hasBonusPoints, let seedNote = tracker.seedNote(over: period) {
                Label(seedNote, systemImage: "star.circle")
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            feet
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    /// What needs someone, each under a line with the button that settles it: its key refused, its indexer left out or disabled.
    @ViewBuilder private var feet: some View {
        if let line = tracker.notReadLine {
            TrackerFoot(title: line, caption: tracker.lastReadLine, color: Palette.toFix) {
                if tracker.isKeyRefused { NewKeyButton() }
            }
        }
        if let state, state.state != .works {
            TrackerFoot(
                title: state.isFailing ? state.leftOutLine() : tracker.disabledLine,
                caption: state.isFailing ? state.failingLine() : tracker.disabledSinceLine()
            ) {
                IndexerButton(state: state, name: tracker.name) {
                    if state.isFailing, let id = tracker.indexerId {
                        try await connection.testIndexerAgain(id, period: period)
                    } else if state.isDisabled {
                        try await connection.enableIndexer(of: tracker, period: period)
                    }
                }
            }
        }
    }

    /// Its ratio and its change; beside its bonus points, each in a tab that picks the chart, when the tracker gives them.
    @ViewBuilder private var figures: some View {
        if let bonusPoints = tracker.bonusPoints {
            HStack(spacing: 8) {
                let change = tracker.change(over: period)
                CurveTab(
                    title: "Ratio",
                    value: tracker.ratio.map { Format.ratio($0) } ?? "–",
                    change: change?.text,
                    changeColor: change?.isUp == true ? Palette.ok : Palette.secondaryText,
                    tint: curveTint,
                    isSelected: !showsBonusPoints
                ) { curve = .ratio }
                CurveTab(
                    title: "Bonus points",
                    value: Format.count(bonusPoints),
                    change: tracker.bonusPointsChange(over: period),
                    changeColor: tracker.bonusPointsEarned.rounded() > 0 ? Palette.trackers : Palette.secondaryText,
                    tint: tracker.isDisabled ? Palette.secondaryText : Palette.trackers,
                    isSelected: showsBonusPoints
                ) { curve = .bonusPoints }
            }
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(tracker.ratio.map { Format.ratio($0) } ?? "–")
                    .font(QuaiFont.value)
                    .monospacedDigit()
                    .foregroundStyle(tracker.ratio == nil ? Palette.tertiaryText : Palette.primaryText)
                if let change = tracker.change(over: period) {
                    Text(change.text)
                        .font(QuaiFont.subheadline)
                        .monospacedDigit()
                        .foregroundStyle(change.isUp ? Palette.ok : Palette.secondaryText)
                }
            }
        }
    }

    /// Its ratio's chart with its Low ratio threshold, or its bonus points' with their spends.
    @ViewBuilder private var chart: some View {
        if showsBonusPoints {
            if tracker.bonusPointsCurve.count > 1 {
                ReadingsChart(
                    points: tracker.bonusPointsCurve,
                    scale: ChartScale(counts: tracker.bonusPointsCurve.map(\.value)),
                    period: period,
                    tint: tracker.isDisabled ? Palette.secondaryText : Palette.trackers,
                    readout: { Format.count($0) },
                    spends: tracker.bonusPointsSpends
                )
                .frame(height: 150)
                .accessibilityLabel("\(tracker.name): bonus points over time")
                .accessibilityValue("\(Format.count(tracker.bonusPoints ?? 0)) now")
            } else {
                Text("A reading every hour.")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
        } else if tracker.readings.count > 1 {
            ReadingsChart(
                points: tracker.points,
                // The threshold in the range, so its line shows.
                scale: ChartScale(ratios: tracker.readings.map(\.ratio) + [tracker.threshold].compactMap(\.self)),
                period: period,
                tint: curveTint,
                readout: { Format.ratio($0) },
                threshold: tracker.threshold
            )
            .frame(height: 150)
            .accessibilityLabel("\(tracker.name): ratio over time")
            .accessibilityValue(tracker.ratio.map { "\(Format.ratio($0)) now" } ?? "Not read")
        } else {
            Text("A reading every hour.")
                .font(QuaiFont.caption)
                .foregroundStyle(Palette.tertiaryText)
        }
    }
}

/// At a tracker card's foot, under a line: what needs someone in a few words, and the button that settles it.
private struct TrackerFoot<Action: View>: View {
    let title: String
    let caption: String?
    var color = Palette.primaryText
    @ViewBuilder let action: Action

    var body: some View {
        Rectangle().fill(Palette.separator).frame(height: 1)
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(color)
                if let caption {
                    Text(caption).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            Spacer(minLength: 8)
            action
        }
    }
}

/// Opens Quai Home's console on its Trackers page, where a key is set; nothing when this iPhone has no address of it.
private struct NewKeyButton: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL

    var body: some View {
        if !connection.consoleURLs.isEmpty {
            Button("Set new key") {
                Task { if let console = await connection.consoleToOpen() { openURL(console.consolePage("trackers")) } }
            }
            .buttonStyle(FixButtonStyle(prominent: false))
            .fixedSize()
            .accessibilityHint("Opens Quai Home's console")
        }
    }
}

/// One of a tracker card's two tabs, Ratio or Bonus points: its figure now and its change over the
/// period, always in sight; tapped, the card's chart draws it. Picked: raised, ringed in its color.
private struct CurveTab: View {
    let title: String
    let value: String
    let change: String?
    let changeColor: Color
    let tint: Color
    let isSelected: Bool
    let select: () -> Void

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 14, style: .continuous) }

    var body: some View {
        Button(action: select) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title.uppercased())
                    .font(.system(.caption, weight: .semibold))
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(1)
                Text(value)
                    .scaledFont(26, weight: .bold, relativeTo: .title)
                    .monospacedDigit()
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                if let change {
                    Text(change)
                        .font(.system(.footnote, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(changeColor)
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(isSelected ? Palette.raised : Color.clear, in: shape)
            .overlay(shape.strokeBorder(isSelected ? tint : Palette.outline, lineWidth: isSelected ? 2 : 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
