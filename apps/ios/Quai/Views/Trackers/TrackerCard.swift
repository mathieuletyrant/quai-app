import Charts
import SwiftUI

/// Which curve a tracker's card draws: its ratio, or its bonus points (GLOSSARY) when the tracker gives them.
enum TrackerCurve {
    case ratio
    case bonusPoints
}

/// One tracker: its ratio now and its change over the period (beside its bonus points, each in a tab
/// that picks the chart, when the tracker gives them), why it wasn't read, its chart (the ratio's with
/// its Low ratio threshold, or the bonus points' with their spends), its upload and download, what it
/// spent, earns an hour and seeds; at its foot, what its indexer's state calls for (Test again, Enable).
/// On its page, its downloads are marked under the ratio's curve, a tap picking the nearest.
struct TrackerCard: View {
    let tracker: TrackerRatio
    let period: StoragePeriod
    /// Marked under the ratio's curve (GLOSSARY: Tracker downloads).
    var downloads: [TrackerDownload] = []
    /// The download picked on the chart, by its hash.
    var picked: Binding<String?>?
    @Environment(Connection.self) private var connection
    @State private var curve = TrackerCurve.ratio

    /// The bonus points' chart, while its tab is picked and the tracker gives them.
    private var showsBonusPoints: Bool { curve == .bonusPoints && tracker.hasBonusPoints }

    private var state: IndexerState? { tracker.shownState }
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
                    Badge(text: String(localized: "NOT READ"), fill: Palette.toFix.opacity(0.16), color: Palette.toFix)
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
                        try await connection.testIndexerAgain(id)
                    } else if state.isDisabled {
                        try await connection.enableIndexer(of: tracker)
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
                    title: String(localized: "Ratio"),
                    value: tracker.ratio.map { Format.ratio($0) } ?? "–",
                    change: change?.text,
                    changeColor: change?.isUp == true ? Palette.ok : Palette.secondaryText,
                    tint: curveTint,
                    isSelected: !showsBonusPoints
                ) { curve = .ratio }
                CurveTab(
                    title: String(localized: "Bonus points"),
                    value: Format.count(bonusPoints),
                    change: tracker.bonusPointsChange(over: period),
                    changeColor: tracker.bonusPointsEarned.rounded() > 0 ? Palette.bonusPoints : Palette.secondaryText,
                    tint: tracker.isDisabled ? Palette.secondaryText : Palette.bonusPoints,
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
                    tint: tracker.isDisabled ? Palette.secondaryText : Palette.bonusPoints,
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
            let ticks = downloads.map(\.tick)
            ReadingsChart(
                points: tracker.points,
                // The threshold in the range, so its line shows.
                scale: ChartScale(ratios: tracker.readings.map(\.ratio) + [tracker.threshold].compactMap(\.self), marked: !ticks.isEmpty),
                period: period,
                tint: curveTint,
                readout: { Format.ratio($0) },
                threshold: tracker.threshold,
                marks: ticks,
                selected: picked?.wrappedValue,
                tapped: { date in picked?.wrappedValue = ticks.nearest(to: date)?.id }
            )
            .frame(height: 150)
            .accessibilityLabel("\(tracker.name): ratio over time")
            .accessibilityValue(tracker.ratio.map { String(localized: "\(Format.ratio($0)) now") } ?? String(localized: "Not read"))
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
