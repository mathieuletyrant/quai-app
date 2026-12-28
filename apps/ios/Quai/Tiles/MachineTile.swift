import SwiftUI

/// What the Machine tile shows (GLOSSARY: Machine): the machine Quai Home runs on, now.
struct MachineReading: Equatable {
    /// The share of the processor in use, 0 to 1.
    let cpu: Double
    let usedBytes: Double
    let totalBytes: Double
    /// Bytes per second; nil in a home that doesn't give Quai Home its machine's network.
    let network: MachineSpeeds?

    /// Nil when Quai Home can't read its machine: no tile.
    init?(_ machine: Components.Schemas.Machine) {
        guard let now = machine.now else { return nil }
        cpu = now.cpu
        usedBytes = now.memory.usedBytes
        totalBytes = now.memory.totalBytes
        network = now.network.map { MachineSpeeds(down: $0.down, up: $0.up) }
    }

    /// The share of the memory in use, 0 to 1.
    var memory: Double { totalBytes > 0 ? min(max(usedBytes / totalBytes, 0), 1) : 0 }

    var cpuLine: String { Format.percent(cpu) }
    var usedLine: String { Format.bytes(usedBytes) }
    var totalLine: String { "/ \(Format.bytes(totalBytes))" }

    /// "Machine, CPU 23%, memory 5.1 GB of 8 GB, down 5.2 MB/s, up 1.1 MB/s"
    var spoken: String {
        guard let network else {
            return String(localized: "Machine, CPU \(cpuLine), memory \(usedLine) of \(Format.bytes(totalBytes))")
        }
        return String(localized: "Machine, CPU \(cpuLine), memory \(usedLine) of \(Format.bytes(totalBytes)), down \(Format.speed(network.down)), up \(Format.speed(network.up))")
    }
}

/// What the machine takes and sends on its network, in bytes per second.
struct MachineSpeeds: Equatable {
    let down: Double
    let up: Double

    /// The two on one short line ("↓ 5.2  ↑ 1.1  MB/s"): a number each, in the unit of the larger one.
    struct Short: Equatable {
        let down: String
        let up: String
        let unit: String
    }

    var short: Short {
        let larger = max(down, up)
        let units: ByteCountFormatStyle.Units = larger >= 1_000_000_000 ? .gb : larger >= 1_000_000 ? .mb : .kb
        // As `Format.speed` writes them ("5.2 MB"), the number and its unit apart.
        let said = [down, up].map {
            Int64($0).formatted(.byteCount(style: .file, allowedUnits: units, spellsOutZero: false)).split(whereSeparator: \.isWhitespace).map(String.init)
        }
        return Short(down: said[0].first ?? "", up: said[1].first ?? "", unit: String(localized: "\(said[0].last ?? "")/s"))
    }
}

/// The Machine tile's last 24 hours (GLOSSARY: Machine readings), an average an hour: the last hour
/// kept at the end, nil for one nothing was kept for.
struct MachineDay: Equatable {
    let cpu: [Double?]
    let memory: [Double?]
    /// Shares of the busiest of the two over the day: one scale, so one can be read against the other.
    let down: [Double?]
    let up: [Double?]

    static let hours = 24
    private static let hourMs: Double = 3_600_000

    /// Nil before a first hour was kept: no curve.
    init?(_ kept: [Components.Schemas.MachineHour]) {
        guard let last = kept.map(\.at).max() else { return nil }
        let byHour = Dictionary(kept.map { (Int(((last - $0.at) / Self.hourMs).rounded()), $0) }) { first, _ in first }
        let hours = (0..<Self.hours).reversed().map { byHour[$0] }
        cpu = hours.map { $0?.cpu }
        memory = hours.map { $0?.memory }
        let busiest = hours.compactMap { $0?.network }.map { max($0.down, $0.up) }.max() ?? 0
        let share = { (speed: Double?) in speed.map { busiest > 0 ? $0 / busiest : 0 } }
        down = hours.map { share($0?.network?.down) }
        up = hours.map { share($0?.network?.up) }
    }
}

/// A day of the machine as a curve, from nothing at its foot to all of it at its top. It breaks over the
/// hours nothing was kept for.
struct MachineCurve: View {
    let shares: [Double?]
    let color: Color
    /// The area under the line is tinted.
    var filled = true

    var body: some View {
        Canvas { context, size in
            for run in Self.runs(shares) {
                let points = run.map { Self.point(hour: $0.hour, share: $0.share, of: shares.count, in: size) }
                guard let first = points.first, let last = points.last else { continue }
                if points.count == 1 {
                    context.fill(Path(ellipseIn: CGRect(x: first.x - 1.5, y: first.y - 1.5, width: 3, height: 3)), with: .color(color))
                    continue
                }
                let line = Self.line(through: points)
                if filled {
                    var area = line
                    area.addLine(to: CGPoint(x: last.x, y: size.height))
                    area.addLine(to: CGPoint(x: first.x, y: size.height))
                    area.closeSubpath()
                    context.fill(area, with: .color(color.opacity(0.14)))
                }
                context.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
            }
        }
        .accessibilityHidden(true)
    }

    /// The hours kept one after the other, each with its place in the day.
    nonisolated static func runs(_ shares: [Double?]) -> [[(hour: Int, share: Double)]] {
        var runs: [[(hour: Int, share: Double)]] = []
        for (hour, share) in shares.enumerated() {
            guard let share else { continue }
            if let before = runs.last?.last, before.hour == hour - 1 {
                runs[runs.count - 1].append((hour: hour, share: share))
            } else {
                runs.append([(hour: hour, share: share)])
            }
        }
        return runs
    }

    /// Where an hour is drawn: the line's own width kept inside.
    nonisolated static func point(hour: Int, share: Double, of hours: Int, in size: CGSize) -> CGPoint {
        CGPoint(
            x: 1.5 + (size.width - 3) * CGFloat(hour) / CGFloat(max(hours - 1, 1)),
            y: size.height - 2 - CGFloat(min(max(share, 0), 1)) * (size.height - 4)
        )
    }

    /// Smooth, and never past an hour's own height.
    private nonisolated static func line(through points: [CGPoint]) -> Path {
        var path = Path()
        path.addLines(Array(points.prefix(1)))
        let leans = leans(points.map(\.y))
        for next in points.indices.dropFirst() {
            let from = points[next - 1]
            let to = points[next]
            let third = (to.x - from.x) / 3
            path.addCurve(
                to: to,
                control1: CGPoint(x: from.x + third, y: from.y + leans[next - 1] / 3),
                control2: CGPoint(x: to.x - third, y: to.y - leans[next] / 3)
            )
        }
        return path
    }

    /// How much the line climbs an hour as it goes through each one: the hours around it, evened out
    /// (their harmonic mean), and flat at a peak or a dip, so the line never passes it.
    nonisolated static func leans(_ heights: [CGFloat]) -> [CGFloat] {
        let steps = zip(heights.dropFirst(), heights).map { $0 - $1 }
        guard let first = steps.first, let last = steps.last else { return heights.map { _ in 0 } }
        let between = zip(steps, steps.dropFirst()).map { before, after in
            before * after > 0 ? 2 * before * after / (before + after) : 0
        }
        return [first] + between + [last]
    }
}

/// The small Machine tile's two rings: the processor outside, the memory inside.
private struct MachineRings: View {
    let reading: MachineReading
    let size: CGFloat
    private let width: CGFloat = 7

    var body: some View {
        TileDrawing { drawn in
            ZStack {
                ring(reading.cpu * drawn, color: Palette.machine)
                    .padding(width / 2)
                ring(reading.memory * drawn, color: Palette.releases)
                    .padding(width * 1.5 + 2.5)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private func ring(_ share: Double, color: Color) -> some View {
        ZStack {
            Circle().stroke(Palette.barTrack, lineWidth: width)
            Circle().trim(from: 0, to: share)
                .stroke(color, style: StrokeStyle(lineWidth: width, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
    }
}

/// The Home's Machine tile: the machine Quai Home runs on, followed (GLOSSARY: Follow) while the Home
/// is shown, which its dot says. Large, its processor and its memory side by side, each over its last 24
/// hours, and its network under them; small, two rings and the two speeds. No network in a home that
/// doesn't give it to Quai Home. It opens nothing.
struct MachineTile: View {
    let reading: MachineReading
    /// The last read answered: the dot beats.
    var follows = true
    var small = false
    /// The last 24 hours; nil before a first one was kept.
    var day: MachineDay?

    nonisolated static let symbol = "cpu"

    var body: some View {
        Group {
            if small { smallBody } else { largeBody }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(reading.spoken)
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: String(localized: "Machine"), systemImage: Self.symbol, color: Palette.machine, follows: follows)
            Spacer(minLength: 4)
            HStack(spacing: 10) {
                MachineRings(reading: reading, size: reading.network == nil ? 78 : 70)
                VStack(alignment: .leading, spacing: 5) {
                    figure("CPU", reading.cpuLine, color: Palette.machine)
                    figure(String(localized: "Memory"), reading.usedLine, color: Palette.releases)
                }
            }
            Spacer(minLength: 4)
            if let network = reading.network { speeds(network.short) }
        }
    }

    /// One of the small tile's two figures, in its ring's color.
    private func figure(_ name: String, _ value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(name)
                .font(TileFont.caption)
                .foregroundStyle(TileInk.muted)
            Text(value)
                .font(TileFont.nameEmphasized)
                .monospacedDigit()
                .foregroundStyle(color)
                .rolls(with: value)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }

    /// The small tile's last line: "↓ 5.2  ↑ 1.1  MB/s".
    private func speeds(_ short: MachineSpeeds.Short) -> some View {
        HStack(spacing: 4) {
            speed("↓", short.down)
            Spacer(minLength: 0)
            speed("↑", short.up)
            Spacer(minLength: 0)
            Text(short.unit)
                .font(TileFont.caption)
                .foregroundStyle(TileInk.muted)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }

    private func speed(_ arrow: String, _ value: String) -> some View {
        HStack(spacing: 3) {
            Text(verbatim: arrow).foregroundStyle(Palette.ok)
            Text(verbatim: value)
                .monospacedDigit()
                .foregroundStyle(TileInk.text)
                .rolls(with: value)
        }
        .font(TileFont.captionEmphasized)
    }

    private var largeBody: some View {
        Tile {
            TileHeader(
                title: String(localized: "Machine"), systemImage: Self.symbol, color: Palette.machine,
                detail: day == nil ? nil : TransfersDay.periodLabel, follows: follows
            )
            HStack(alignment: .top, spacing: 16) {
                part("CPU", color: Palette.machine) { value(reading.cpuLine) } curve: {
                    if let day { curve(height: 50) { MachineCurve(shares: day.cpu, color: Palette.machine) } }
                }
                part(String(localized: "Memory"), color: Palette.releases) {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        value(reading.usedLine)
                        TileCaption(text: reading.totalLine)
                    }
                } curve: {
                    if let day { curve(height: 50) { MachineCurve(shares: day.memory, color: Palette.releases) } }
                }
            }
            if let network = reading.network { networkPart(network) }
        }
    }

    private func networkPart(_ network: MachineSpeeds) -> some View {
        part(String(localized: "Network"), color: Palette.ok) {
            HStack(alignment: .firstTextBaseline, spacing: 16) {
                value("↓ \(Format.speed(network.down))")
                value("↑ \(Format.speed(network.up))")
            }
        } curve: {
            if let day {
                curve(height: 40) {
                    ZStack {
                        MachineCurve(shares: day.down, color: Palette.ok)
                        MachineCurve(shares: day.up, color: TileInk.muted, filled: false)
                    }
                }
            }
        }
    }

    /// One of the large tile's parts: its name after a dot in its color, its value, its day.
    private func part(
        _ name: String, color: Color, @ViewBuilder value: () -> some View, @ViewBuilder curve: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 5) {
                Circle().fill(color).frame(width: 7, height: 7)
                TileCaption(text: name)
            }
            value()
            curve()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func value(_ text: String) -> some View {
        Text(text)
            .font(TileFont.value)
            .monospacedDigit()
            .foregroundStyle(TileInk.text)
            .rolls(with: text)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }

    /// A curve on its foot line, drawn from the left the first time it is seen.
    private func curve(height: CGFloat, @ViewBuilder _ curve: () -> some View) -> some View {
        let shown = curve()
        return TileDrawing { drawn in
            shown.mask(alignment: .leading) { Rectangle().scaleEffect(x: drawn, anchor: .leading) }
        }
        .frame(height: height)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.separator).frame(height: 1) }
        .padding(.top, 5)
    }
}
