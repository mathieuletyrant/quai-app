import SwiftUI

typealias StorageDisk = Components.Schemas.StorageDisk
typealias DiskMark = Components.Schemas.DiskMark

extension Components.Schemas.StorageDisk: Identifiable {}

extension Components.Schemas.DiskMark: Identifiable {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }

    /// ↓ for what arrived (it takes room), ↑ for what's gone (it may give some back).
    var symbol: String { kind == .arrived ? "arrow.down" : "arrow.up" }

    /// The service's color: who did it.
    var color: Color { ServiceLook.color(service.rawValue) }

    /// On the chart's lane.
    var tick: ChartTick { ChartTick(id: id, date: date, color: color, symbol: symbol, ink: ink) }

    /// What it did to the free space: "−11 GB" taken, "+6 GB" surely back; nothing when Quai can't say.
    var sizeText: String? {
        guard let bytes, bytes > 0 else { return nil }
        return (kind == .arrived ? "−" : "+") + Format.bytes(bytes)
    }

    /// The arrow over the service's color: dark on the bright ones (Radarr and Sonarr, on a dark
    /// screen), white on the deep ones, as every service's color is on a light screen.
    var ink: Color {
        service == .radarr || service == .sonarr ? Palette.inkOnBright : Palette.inkOnDeep
    }
}

extension Components.Schemas.DiskReading {
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
}

extension Components.Schemas.StorageDisk {
    /// Its free space over the period, as its chart draws it.
    var points: [ChartPoint] { readings.map { ChartPoint(date: $0.date, value: $0.freeBytes) } }

    /// The disk low threshold its chart draws: once the disk is low, or the curve comes within twice
    /// it. Further, drawing it would squash the curve into a flat line at the top.
    var chartThreshold: Double? {
        guard let threshold = lowBelowBytes else { return nil }
        let lowest = readings.map(\.freeBytes).min() ?? freeBytes
        return low || lowest <= threshold * 2 ? threshold : nil
    }
}

/// The stretch of time the Storage and Trackers screens show, as the segmented control names it.
enum StoragePeriod: String, CaseIterable, Identifiable {
    case week = "7d", month = "30d", year = "1y", all

    var id: String { rawValue }

    var title: String {
        switch self {
        case .week: String(localized: "1W")
        case .month: String(localized: "1M")
        case .year: String(localized: "1Y")
        case .all: String(localized: "All.period", defaultValue: "All")
        }
    }

    /// After a change over the period: "+0.18 this month".
    var span: String {
        switch self {
        case .week: String(localized: "this week")
        case .month: String(localized: "this month")
        case .year: String(localized: "this year")
        case .all: String(localized: "since the first reading")
        }
    }

    /// Hourly readings up to 30 days: the cursor says the hour too.
    var isHourly: Bool { self == .week || self == .month }

    var api: Components.Schemas.StoragePeriod? { .init(rawValue: rawValue) }
}

extension Components.Schemas.StorageDisk {
    var usedShare: Double { totalBytes > 0 ? 1 - freeBytes / totalBytes : 0 }

    /// "MOVIES · SHOWS"
    var label: String { name.uppercased() }

    /// The mark nearest a date, for a tap on the chart.
    func nearestMark(to date: Date) -> DiskMark? {
        marks.min { abs($0.date.timeIntervalSince(date)) < abs($1.date.timeIntervalSince(date)) }
    }
}

/// Storage: each media disk's free space over time, and what changed it (GLOSSARY: disk
/// readings, disk marks). One card per disk, the fullest first; the selected one lists its marks
/// below, and a mark tapped there (or on the chart) shows on the chart.
struct StorageView: View {
    @Environment(Connection.self) private var connection
    @State private var period: StoragePeriod = .month
    @State private var selectedDisk: String?
    @State private var selectedMark: String?
    @State private var showsAllMarks = false
    @State private var freesUpSpace = false

    /// `mark`: the mark shown on the chart from the start (the screenshots').
    init(mark: String? = nil) { _selectedMark = State(initialValue: mark) }

    private var storage: Components.Schemas.Storage? { connection.storage }
    private var disks: [StorageDisk] { storage?.disks ?? [] }
    /// One disk is always selected: the one tapped, else the fullest.
    private var disk: StorageDisk? { disks.first { $0.id == selectedDisk } ?? disks.first }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Storage"))
        } content: {
            SegmentedPicker(title: String(localized: "Period"), selection: $period, options: StoragePeriod.allCases, label: \.title)
            ReadStates(\.storage, failing: String(localized: "Can't read the disks"), isEmpty: disks.isEmpty) {
                ForEach(notes, id: \.self) { note in
                    ScreenNote(note)
                }
            } empty: {
                MessageTile(
                    title: String(localized: "No disk yet"),
                    message: String(localized: "First reading within the hour."),
                    systemImage: "internaldrive",
                    color: Palette.accent
                )
            }
            ForEach(disks) { shown in
                DiskCard(
                    disk: shown,
                    period: period,
                    selected: disks.count > 1 && shown.id == disk?.id,
                    mark: shown.id == disk?.id ? selectedMark : nil
                ) { picked in
                    select(shown, mark: picked)
                }
            }
            // While anything only seeds, whatever the free space: a tool for when room is wanted.
            if let seedingOnly = connection.seedingOnly, !seedingOnly.items.isEmpty {
                FreeUpSpaceRow(list: seedingOnly) { freesUpSpace = true }
            }
            if let disk {
                marks(of: disk)
            }
        }
        .task { await connection.loadSeedingOnly() }
        .task(id: period) {
            await connection.loadStorage(period)
            if let selectedMark, disk?.marks.contains(where: { $0.id == selectedMark }) != true { self.selectedMark = nil }
        }
        .refreshable {
            await connection.loadStorage(period)
            await connection.loadSeedingOnly(now: true)
        }
        .sheet(isPresented: $showsAllMarks) {
            if let disk {
                AllMarksView(disk: disk) { picked in
                    showsAllMarks = false
                    selectedMark = picked.id
                    period = .all
                }
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
            }
        }
        // What was removed shows at once: the disks' free space now, and its marks.
        .sheet(isPresented: $freesUpSpace, onDismiss: reloadDisks) {
            FreeUpSpaceSheet()
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
    }

    /// The disks again, over the period shown: after Free up space, their free space and marks.
    private func reloadDisks() {
        Task { await connection.loadStorage(period) }
    }

    /// The disk's marks of the period, newest first, then all of them.
    @ViewBuilder private func marks(of disk: StorageDisk) -> some View {
        if disk.marks.isEmpty {
            if disk.allMarks > 0 { allMarksButton(disk) }
        } else {
            let marksTitle = String(localized: "Marks")
            LongGroupedSection(header: disks.count > 1 ? "\(disk.name) · \(marksTitle)" : marksTitle, items: disk.marks) { mark in
                Button { select(disk, mark: mark.id == selectedMark ? nil : mark.id) } label: {
                    DiskMarkRow(mark: mark, selected: mark.id == selectedMark)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows it on the chart")
            } last: {
                if Int(disk.allMarks) > disk.marks.count { allMarksButton(disk) }
            }
        }
    }

    private func allMarksButton(_ disk: StorageDisk) -> some View {
        Button { showsAllMarks = true } label: {
            ListRow(title: String(localized: "All \(Int(disk.allMarks)) marks"), chevron: true)
        }
        .buttonStyle(.plain)
    }

    private func select(_ disk: StorageDisk, mark: String?) {
        withAnimation(.smooth(duration: 0.2)) {
            if disk.id != self.disk?.id { selectedDisk = disk.id }
            selectedMark = mark
        }
    }

    /// What may be missing, and why.
    private var notes: [String] {
        guard let storage, !storage.unavailable.isEmpty else { return [] }
        let names = storage.unavailable.map { ServiceLook.name($0.rawValue) }.joined(separator: String(localized: " and "))
        if storage.unavailable.count == 1 {
            return [String(localized: "\(names) didn't answer: its disks show their last reading. Pull to try again.")]
        }
        return [String(localized: "\(names) didn't answer: their disks show their last reading. Pull to try again.")]
    }
}

/// One media disk: what it holds, its free space now, its chart over the period. Tapping it
/// selects it (its marks list below); tapping the chart picks the nearest mark, pressing and
/// dragging on it moves a cursor along the curve.
struct DiskCard: View {
    let disk: StorageDisk
    let period: StoragePeriod
    /// Outlined: the disk whose marks list below (only among several).
    let selected: Bool
    /// The mark shown on the chart.
    let mark: String?
    let pick: (String?) -> Void

    private var tint: Color { disk.low ? Palette.toFix : Palette.storage }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "internaldrive.fill")
                    .font(.system(.footnote, weight: .bold))
                    .foregroundStyle(tint)
                Text(disk.label)
                    .font(QuaiFont.eyebrow)
                    .foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                if disk.low {
                    Badge(text: String(localized: "RUNNING LOW"), fill: Palette.toFix.opacity(0.16), color: Palette.toFix)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Format.bytes(disk.freeBytes))
                    .font(QuaiFont.value)
                    .monospacedDigit()
                    .foregroundStyle(disk.low ? Palette.toFix : Palette.primaryText)
                Text("free of \(Format.bytes(disk.totalBytes))")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
            }
            if disk.readings.count > 1 {
                ReadingsChart(
                    points: disk.points,
                    scale: ChartScale(freeBytes: disk.readings.map(\.freeBytes) + [disk.chartThreshold].compactMap(\.self)),
                    period: period,
                    tint: tint,
                    readout: { Format.bytes($0) },
                    threshold: disk.chartThreshold,
                    marks: disk.marks.map(\.tick),
                    selected: mark,
                    tapped: { date in pick(disk.nearestMark(to: date)?.id) }
                )
                .frame(height: 170)
                .accessibilityLabel("\(disk.name): free space over time")
                .accessibilityValue("\(Format.bytes(disk.freeBytes)) free now, \(disk.marks.count) marks")
            } else {
                ProgressBar(value: disk.usedShare, color: tint)
                Text("A reading every hour.")
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous)
                .strokeBorder(selected ? Palette.accent : .clear, lineWidth: 2)
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .onTapGesture { pick(nil) }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

/// One mark: its arrow in the service's color, the title, then who did what, and the day.
struct DiskMarkRow: View {
    let mark: DiskMark
    var selected = false

    var body: some View {
        HStack(spacing: 12) {
            SymbolSquare(systemImage: mark.symbol, color: mark.color, size: 30)
            VStack(alignment: .leading, spacing: 3) {
                Text(mark.title)
                    .font(QuaiFont.bodyEmphasized)
                    .foregroundStyle(Palette.primaryText)
                    .oneLineUnlessLarge()
                ServiceLine(services: [mark.service.rawValue], detail: Text(mark.detail))
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(mark.date, format: .dateTime.month(.abbreviated).day())
                    .font(QuaiFont.caption.monospacedDigit())
                    .foregroundStyle(Palette.tertiaryText)
                if let size = mark.sizeText {
                    Text(size)
                        .font(QuaiFont.caption.monospacedDigit())
                        .fontWeight(.semibold)
                        .foregroundStyle(mark.kind == .gone ? Palette.ok : Palette.secondaryText)
                }
            }
            .fixedSize()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        // Edge to edge: its section clips it to the card's corners, whichever row it is.
        .background { Rectangle().fill(selected ? Palette.raised : .clear) }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

/// Every mark of one disk, whatever the period. Picking one shows it on the chart, over All.
struct AllMarksView: View {
    @Environment(Connection.self) private var connection
    let disk: StorageDisk
    let pick: (DiskMark) -> Void
    @State private var marks: [DiskMark]?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Screen(isSheetRoot: true) {
                ScreenHeader(title: "\(disk.name)", subtitle: String(localized: "\(Int(disk.allMarks)) marks"))
            } content: {
                if let error {
                    MessageTile.failure(String(localized: "Can't read the marks"), error)
                }
                if let marks {
                    LongGroupedSection(items: marks) { mark in
                        Button { pick(mark) } label: { DiskMarkRow(mark: mark) }
                            .buttonStyle(.plain)
                            .accessibilityHint("Shows it on the chart")
                    }
                } else if error == nil {
                    ScreenLoading()
                }
            }
        }
        .task {
            do {
                marks = try await connection.storage(.all).disks.first { $0.id == disk.id }?.marks ?? []
            } catch {
                self.error = error.message(replacing: nil)
            }
        }
    }
}
