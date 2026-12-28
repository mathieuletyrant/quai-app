import SwiftUI
import WidgetKit

/// The fullest media disk's free space (GLOSSARY: Widget).
struct StorageWidgetView: View {
    let content: WidgetContent<Components.Schemas.Storage>
    let family: WidgetFamily

    private static let title = String(localized: "Storage")
    private static let symbol = "internaldrive.fill"

    var body: some View {
        switch content {
        case .notPaired, .silent:
            WidgetNoAnswer(family: family, title: Self.title, systemImage: Self.symbol, color: Palette.storage, paired: content != .notPaired)
        case let .read(storage, offlineSince):
            // The home lists the fullest first; a disk whose service didn't answer comes with its last reading.
            if let disk = storage.disks.first {
                read(DiskReading(.init(freeBytes: disk.freeBytes, totalBytes: disk.totalBytes)), low: disk.low, offlineSince: offlineSince)
            } else {
                none(offlineSince: offlineSince)
            }
        }
    }

    @ViewBuilder private func none(offlineSince: Date?) -> some View {
        let line = String(localized: "No disk yet")
        switch family {
        case .accessoryCircular: LockCircle(systemImage: Self.symbol, value: "–", offlineSince: offlineSince).widgetLabel(line, offlineSince: offlineSince)
        case .accessoryRectangular: LockRectangle(title: Self.title, systemImage: Self.symbol, offlineSince: offlineSince) { Text(line) }
        default:
            WidgetLine(text: line) {
                WidgetHeader(title: Self.title, systemImage: Self.symbol, color: Palette.storage, offlineSince: offlineSince, stacked: family == .systemSmall)
            }
        }
    }

    @ViewBuilder private func read(_ disk: DiskReading, low: Bool, offlineSince: Date?) -> some View {
        switch family {
        case .accessoryCircular:
            Gauge(value: disk.usedShare) {
                Image(systemName: offlineSince == nil ? Self.symbol : WidgetOffline.symbol)
            } currentValueLabel: {
                // "793 GB" on two lines: on one, the circle cuts it.
                VStack(spacing: 0) {
                    let parts = disk.free.split(whereSeparator: \.isWhitespace)
                    ForEach(parts.indices, id: \.self) { index in
                        Text(parts[index]).font(.system(size: index == 0 ? 15 : 9, weight: .bold, design: .rounded))
                    }
                }
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            }
            .gaugeStyle(.accessoryCircular)
            .widgetAccentable()
            .widgetLabel(String(localized: "\(disk.free) free"), offlineSince: offlineSince)
        case .accessoryRectangular:
            LockRectangle(title: Self.title, systemImage: Self.symbol, offlineSince: offlineSince) {
                Text("\(disk.free) free").font(.headline)
                Gauge(value: disk.usedShare) { EmptyView() }
                    .gaugeStyle(.accessoryLinearCapacity)
                    .accessibilityHidden(true)
            }
        default: home(disk, color: low ? Palette.toFix : Palette.storage, low: low, offlineSince: offlineSince)
        }
    }

    private func home(_ disk: DiskReading, color: Color, low: Bool, offlineSince: Date?) -> some View {
        let small = family == .systemSmall
        let layout = small ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 7))
        return VStack(alignment: .leading, spacing: 0) {
            WidgetHeader(title: Self.title, systemImage: Self.symbol, color: color, offlineSince: offlineSince, stacked: small)
            Spacer(minLength: 8)
            layout {
                Text(disk.free).font(TileFont.reading).foregroundStyle(low ? color : TileInk.text)
                Text(disk.ofTotal).font(TileFont.caption).foregroundStyle(TileInk.muted)
            }
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            WidgetBar(value: disk.usedShare, color: color).padding(.top, 10)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A bar that still reads in one ink: its track is faint there.
private struct WidgetBar: View {
    let value: Double
    let color: Color
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        ProgressBar(value: value, color: color, height: 8, track: mode == .fullColor ? Palette.barTrack : Palette.barTrack.opacity(0.25))
            .widgetAccentable()
            .accessibilityHidden(true)
    }
}
